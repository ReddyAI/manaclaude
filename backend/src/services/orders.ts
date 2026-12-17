import {
  ORDER_STATUSES,
  parseDateWithFormat,
  itemsForCharge,
  orderCandidates,
  orderSplitLines,
  addDays,
  type Id,
  type Merchant,
  type Order,
  type OrderApplyResponse,
  type OrderImportItem,
  type OrderImportResponse,
  type OrderSource,
  type OrderStatus,
  type OrdersResponse,
  type Transaction,
} from '@manaclaude/shared';
import { batchInChunks, insertStatement, selectAll, selectOne, updateStatement } from '../db/table';
import { merchantsTable, ordersTable, transactionsTable } from '../db/tables';
import { ApiError, badRequest, conflict, notFound } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { getTransaction } from './transactions';
import { splitTransaction } from './splits';

/** Statuses the person settled; an import never changes these. */
const SETTLED: readonly OrderStatus[] = ['applied', 'dismissed'];

function sameData(a: Order, b: OrderImportItem): boolean {
  return (
    a.orderedOn === b.orderedOn &&
    a.total === b.total &&
    a.currency === b.currency &&
    JSON.stringify(a.shipments) === JSON.stringify(b.shipments ?? [])
  );
}

/**
 * Puts orders back where their transaction changed under them: a matched or
 * split order whose transaction is gone waits for a match again, and a split
 * order whose split was undone is matched again.
 */
export async function reconcileOrders(db: D1Database, now = nowIso()): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE orders SET status = 'unmatched', matched_transaction_id = NULL, updated_at = ?
         WHERE status IN ('matched', 'applied') AND NOT EXISTS (
           SELECT 1 FROM transactions t WHERE t.id = orders.matched_transaction_id)`,
      )
      .bind(now),
    db
      .prepare(
        `UPDATE orders SET status = 'matched', updated_at = ?
         WHERE status = 'applied' AND EXISTS (
           SELECT 1 FROM transactions t WHERE t.id = orders.matched_transaction_id
           AND t.is_split_parent = 0)`,
      )
      .bind(now),
  ]);
}

/**
 * Matches every order that waits (unmatched or ambiguous) against the stored
 * charges. Auto-match only when the order and charge are each other's
 * sole candidate. Keep existing matches reserved across imports.
 */
export async function matchOrders(db: D1Database, now = nowIso()): Promise<Map<Id, OrderStatus>> {
  await reconcileOrders(db, now);
  const waiting = await selectAll(
    db,
    ordersTable,
    "status IN ('unmatched', 'ambiguous')",
    [],
    'ordered_on, id',
  );
  const result = new Map<Id, OrderStatus>();
  if (waiting.length === 0) return result;
  const first = waiting[0]!.orderedOn;
  const last = addDays(waiting.at(-1)!.orderedOn, 8);
  const [txns, merchants, held] = await Promise.all([
    selectAll(
      db,
      transactionsTable,
      'amount < 0 AND split_parent_id IS NULL AND date >= ? AND date <= ?',
      [first, last],
    ),
    selectAll(db, merchantsTable),
    db
      .prepare(
        "SELECT matched_transaction_id AS id FROM orders WHERE status IN ('matched', 'applied') AND matched_transaction_id IS NOT NULL",
      )
      .all<{ id: string }>(),
  ]);
  const taken = new Set(held.results.map((r) => r.id));
  const byId = new Map<Id, Merchant>(merchants.map((m) => [m.id, m]));
  // Keep only the sole candidate per order and a set of contested IDs,
  // even if many same-price orders share hundreds of possible charges.
  const seen = new Set<Id>();
  const contested = new Set<Id>();
  const candidates = waiting.map((order) => {
    const found = orderCandidates(order, txns, { merchants: byId, taken });
    for (const txn of found) {
      if (seen.has(txn.id)) contested.add(txn.id);
      seen.add(txn.id);
    }
    return { order, count: found.length, sole: found.length === 1 ? found[0]!.id : null };
  });
  const writes: [Id, OrderStatus, Id | null, string][] = [];
  for (const { order, count, sole } of candidates) {
    const matchedTransactionId = sole && !contested.has(sole) ? sole : null;
    const status: OrderStatus = matchedTransactionId
      ? 'matched'
      : count
        ? 'ambiguous'
        : 'unmatched';
    result.set(order.id, status);
    if (status !== order.status || matchedTransactionId !== order.matchedTransactionId)
      writes.push([order.id, status, matchedTransactionId, order.updatedAt]);
  }
  // One statement regardless of the number of matches. A concurrent review
  // or reimport takes priority over the snapshot used by the matcher.
  if (writes.length) {
    await db
      .prepare(
        `UPDATE orders AS o SET status = json_extract(w.value, '$[1]'),
      matched_transaction_id = json_extract(w.value, '$[2]'), updated_at = ?
      FROM json_each(?) AS w
      WHERE o.id = json_extract(w.value, '$[0]') AND o.updated_at = json_extract(w.value, '$[3]')
      AND o.status IN ('unmatched','ambiguous')
      AND NOT EXISTS (SELECT 1 FROM orders held WHERE held.matched_transaction_id = json_extract(w.value, '$[2]')
        AND held.status IN ('matched','applied'))`,
      )
      .bind(now, JSON.stringify(writes))
      .run();
  }
  return result;
}

/**
 * Saves the orders of one import. A known order (same source and shop order
 * number) is updated, never duplicated; one that is applied or dismissed is
 * left as it is. When an order's date, total, currency or shipments change,
 * its match is made again. Then every waiting order is matched.
 */
export async function importOrders(
  db: D1Database,
  source: OrderSource,
  incoming: readonly OrderImportItem[],
  now = nowIso(),
): Promise<OrderImportResponse> {
  // The last copy of a repeated order number in one request wins.
  const unique = new Map<string, OrderImportItem>();
  for (const o of incoming) unique.set(o.externalOrderId, o);
  const ids = [...unique.keys()];
  const existing = new Map<string, Order>();
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const rows = await selectAll(
      db,
      ordersTable,
      `source = ? AND external_order_id IN (${part.map(() => '?').join(', ')})`,
      [source, ...part],
    );
    for (const r of rows) existing.set(r.externalOrderId, r);
  }
  const counts: OrderImportResponse = {
    new: 0,
    updated: 0,
    unchanged: 0,
    matched: 0,
    ambiguous: 0,
    unmatched: 0,
  };
  const writes: D1PreparedStatement[] = [];
  const touched: Id[] = [];
  for (const o of unique.values()) {
    const old = existing.get(o.externalOrderId);
    const data = {
      orderedOn: o.orderedOn,
      total: o.total,
      currency: o.currency,
      items: o.items.map((i) => ({
        title: i.title,
        quantity: i.quantity,
        amount: i.amount,
        shippedOn: i.shippedOn ?? null,
      })),
      shipments: o.shipments ?? [],
    };
    if (!old) {
      const order: Order = {
        id: newId('ord'),
        source,
        externalOrderId: o.externalOrderId,
        ...data,
        matchedTransactionId: null,
        status: 'unmatched',
        createdAt: now,
        updatedAt: now,
      };
      writes.push(insertStatement(db, ordersTable, order));
      touched.push(order.id);
      counts.new += 1;
      continue;
    }
    touched.push(old.id);
    if (SETTLED.includes(old.status)) {
      counts.unchanged += 1;
      continue;
    }
    const rematch = !sameData(old, o);
    const changed = rematch || JSON.stringify(old.items) !== JSON.stringify(data.items);
    if (!changed) {
      counts.unchanged += 1;
      continue;
    }
    writes.push(
      updateStatement(
        db,
        ordersTable,
        { id: old.id },
        {
          ...data,
          updatedAt: now,
          ...(rematch ? { status: 'unmatched' as const, matchedTransactionId: null } : {}),
        },
      ),
    );
    counts.updated += 1;
  }
  await batchInChunks(db, writes);
  await matchOrders(db, now);
  for (let i = 0; i < touched.length; i += 90) {
    const part = touched.slice(i, i + 90);
    const rows = await db
      .prepare(
        `SELECT status, count(*) AS n FROM orders WHERE id IN (${part.map(() => '?').join(', ')})
         GROUP BY status`,
      )
      .bind(...part)
      .all<{ status: OrderStatus; n: number }>();
    for (const r of rows.results) {
      if (r.status === 'matched' || r.status === 'ambiguous' || r.status === 'unmatched')
        counts[r.status] += r.n;
    }
  }
  return counts;
}

// ---- Listing --------------------------------------------------------------------------

const MAX_LIMIT = 2000;
const DEFAULT_LIMIT = 500;

function encodeCursor(o: Order): string {
  return btoa(JSON.stringify([o.orderedOn, o.id]))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function decodeCursor(cursor: string): [string, string] {
  try {
    if (!/^[A-Za-z0-9_-]{1,400}$/.test(cursor)) throw new Error();
    const v: unknown = JSON.parse(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')));
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string')
      return [v[0], v[1]];
  } catch {
    // The same answer for any cursor this list did not give.
  }
  throw badRequest('Use the cursor returned by this list.', 'invalid_cursor');
}

export async function listOrders(
  db: D1Database,
  q: {
    from?: string;
    to?: string;
    search?: string;
    status?: string;
    limit?: string;
    cursor?: string;
  },
): Promise<OrdersResponse> {
  if (q.status !== undefined && !ORDER_STATUSES.includes(q.status as OrderStatus))
    throw badRequest(`Use a status of ${ORDER_STATUSES.join(', ')}.`, 'invalid_status');
  const limit = q.limit === undefined ? DEFAULT_LIMIT : Number(q.limit);
  if (q.limit !== undefined && (!/^[1-9]\d*$/.test(q.limit) || limit > MAX_LIMIT))
    throw badRequest(`Choose a limit from 1 to ${MAX_LIMIT}.`, 'invalid_limit');
  const where: string[] = [];
  const params: string[] = [];
  for (const value of [q.from, q.to]) {
    if (value !== undefined && parseDateWithFormat(value, 'YYYY-MM-DD') !== value)
      throw badRequest('Use a real order date as YYYY-MM-DD.', 'invalid_date');
  }
  if (q.from && q.to && q.from > q.to)
    throw badRequest('Choose an end date on or after the start.', 'invalid_date');
  if (q.from) {
    where.push('ordered_on >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('ordered_on <= ?');
    params.push(q.to);
  }
  const search = q.search?.trim();
  if (search && search.length > 500)
    throw badRequest('Search with at most 500 characters.', 'invalid_search');
  if (search) {
    where.push(`(instr(lower(external_order_id), lower(?)) > 0 OR EXISTS (
      SELECT 1 FROM json_each(orders.items) item
      WHERE instr(lower(json_extract(item.value, '$.title')), lower(?)) > 0))`);
    params.push(search, search);
  }
  // Status tabs count the entire filtered history, independent of page and selected tab.
  const scope = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const scopeParams = [...params];
  if (q.status) {
    where.push('status = ?');
    params.push(q.status);
  }
  if (q.cursor !== undefined) {
    const [date, id] = decodeCursor(q.cursor);
    where.push('(ordered_on, id) < (?, ?)');
    params.push(date, id);
  }
  await reconcileOrders(db);
  const rows = await selectAll(
    db,
    ordersTable,
    where.join(' AND '),
    params,
    `ordered_on DESC, id DESC LIMIT ${limit + 1}`,
  );
  const orders = rows.slice(0, limit);
  const tally = await db
    .prepare(`SELECT status, count(*) AS n FROM orders ${scope} GROUP BY status`)
    .bind(...scopeParams)
    .all<{ status: OrderStatus; n: number }>();
  const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as Record<
    OrderStatus,
    number
  >;
  for (const r of tally.results) if (r.status in counts) counts[r.status] = r.n;
  return {
    orders,
    nextCursor: rows.length > limit ? encodeCursor(orders.at(-1)!) : null,
    counts,
  };
}

// ---- One order ----------------------------------------------------------------------

async function orderById(db: D1Database, id: Id): Promise<Order> {
  const order = await selectOne(db, ordersTable, 'id = ?', [id]);
  if (!order) throw notFound('Order not found.');
  return order;
}

/** The person picks the charge for an order (any outflow that no other order holds). */
export async function matchOrder(db: D1Database, id: Id, transactionId: Id): Promise<Order> {
  const order = await orderById(db, id);
  if (order.status === 'applied')
    throw conflict('This order is already split by item. Undo the split first.', 'order_applied');
  const txn = await getTransaction(db, transactionId);
  if (!txn) throw notFound('Transaction not found.');
  if (txn.splitParentId) throw badRequest('Pick the whole charge, not one of its split lines.');
  if (txn.amount >= 0) throw badRequest('Pick a charge (money out), not a refund or deposit.');
  const holder = await db
    .prepare(
      "SELECT id FROM orders WHERE matched_transaction_id = ? AND id != ? AND status IN ('matched', 'applied') LIMIT 1",
    )
    .bind(transactionId, id)
    .first<{ id: string }>();
  if (holder) throw conflict('Another order is already matched to this charge.', 'order_taken');
  const now = nowIso();
  await updateStatement(
    db,
    ordersTable,
    { id },
    { status: 'matched', matchedTransactionId: transactionId, updatedAt: now },
  ).run();
  return { ...order, status: 'matched', matchedTransactionId: transactionId, updatedAt: now };
}

/** Leave an order alone: it frees its charge and later imports do not change it. */
export async function dismissOrder(db: D1Database, id: Id): Promise<Order> {
  const order = await orderById(db, id);
  if (order.status === 'applied')
    throw conflict('This order is already split by item. Undo the split first.', 'order_applied');
  const now = nowIso();
  await updateStatement(
    db,
    ordersTable,
    { id },
    { status: 'dismissed', matchedTransactionId: null, updatedAt: now },
  ).run();
  return { ...order, status: 'dismissed', matchedTransactionId: null, updatedAt: now };
}

/**
 * Splits the matched charge into one line per item with the transaction split
 * service, then marks the order applied. A charge that is already split is a
 * 409; undo it with DELETE /v1/transactions/:id/split.
 */
export async function applyOrder(db: D1Database, id: Id): Promise<OrderApplyResponse> {
  await reconcileOrders(db);
  const order = await orderById(db, id);
  if (order.status === 'applied')
    throw conflict('This order is already split by item.', 'already_split');
  if (order.status !== 'matched' || !order.matchedTransactionId)
    throw badRequest('Match the order to a charge first.', 'order_not_matched');
  const txn: Transaction | null = await getTransaction(db, order.matchedTransactionId);
  if (!txn) throw notFound('The matched transaction is gone.');
  if (txn.isSplitParent)
    throw conflict(
      'This transaction is already split. Undo its split first to split it by item.',
      'already_split',
    );
  const items = itemsForCharge(order, -txn.amount);
  const lines = orderSplitLines(items, -txn.amount, txn.categoryId);
  if (lines.length < 2)
    throw badRequest('This order has one item, so there is nothing to split.', 'one_item');
  let split;
  try {
    split = await splitTransaction(db, {
      parentTransactionId: txn.id,
      idempotencyKey: `order:${order.id}`,
      lines,
    });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'split_conflict')
      throw conflict('This transaction is already split.', 'already_split');
    throw e;
  }
  const now = nowIso();
  await updateStatement(db, ordersTable, { id }, { status: 'applied', updatedAt: now }).run();
  return {
    order: { ...order, status: 'applied', updatedAt: now },
    parent: split.parent,
    children: split.children,
  };
}

/** Forget an unlinked export record without ever modifying the ledger. */
export async function deleteOrder(db: D1Database, id: Id): Promise<void> {
  const deleted = await db
    .prepare(
      `DELETE FROM orders WHERE id = ? AND matched_transaction_id IS NULL
    AND status IN ('unmatched', 'ambiguous', 'dismissed')`,
    )
    .bind(id)
    .run();
  if (!deleted.meta.changes && (await selectOne(db, ordersTable, 'id = ?', [id])))
    throw conflict(
      'Dismiss the matched order before deleting it. Undo any item split first.',
      'order_linked',
    );
}
