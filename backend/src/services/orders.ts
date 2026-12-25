import {
  ORDER_STATUSES,
  parseDateWithFormat,
  itemsForCharge,
  orderCandidates,
  orderNumber,
  orderSplitLines,
  orderWindow,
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

/** What the shop says it charged for this order, when it was one charge on a known day. */
function knownChargeDay(order: Order): string | null {
  const [charge, ...more] = order.shipments;
  return charge && more.length === 0 && charge.amount === order.total ? charge.chargedOn : null;
}

/**
 * Orders of one price from the same shop, with as many charges as orders: when
 * the shop says which day it charged each, the days put them in pairs. An order
 * without a charge day in the group leaves all of it for the person.
 */
function pairByDay(
  waiting: readonly { order: Order; found: readonly Transaction[] }[],
): Map<Id, Id> {
  const groups = new Map<string, { order: Order; found: readonly Transaction[] }[]>();
  for (const w of waiting) {
    if (w.found.length === 0) continue;
    const key = [w.order.source, w.order.currency, w.order.total].join('|');
    groups.set(key, [...(groups.get(key) ?? []), w]);
  }
  const pairs = new Map<Id, Id>();
  for (const group of groups.values()) {
    if (group.length < 2 || group.length > PAIR_MAX) continue;
    if (group.some((w) => knownChargeDay(w.order) === null)) continue;
    const charges = [...new Map(group.flatMap((w) => w.found).map((t) => [t.id, t])).values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    );
    if (charges.length !== group.length) continue;
    const orders = [...group].sort(
      (a, b) =>
        knownChargeDay(a.order)!.localeCompare(knownChargeDay(b.order)!) ||
        a.order.externalOrderId.localeCompare(b.order.externalOrderId),
    );
    if (orders.every((w, i) => w.found.some((t) => t.id === charges[i]!.id)))
      orders.forEach((w, i) => pairs.set(w.order.id, charges[i]!.id));
  }
  return pairs;
}

/** Same-price orders looked at together; more than this is left for the person. */
const PAIR_MAX = 12;

/**
 * Matches every order that waits (unmatched or ambiguous) against the stored
 * charges. Auto-match only when the order and charge are each other's
 * sole candidate, or when the shop's own charge days put same-price orders in
 * pairs. Keep existing matches reserved across imports.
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
  const windows = waiting.map(orderWindow);
  const first = windows.reduce((d, w) => (w.from < d ? w.from : d), windows[0]!.from);
  const last = windows.reduce((d, w) => (w.to > d ? w.to : d), windows[0]!.to);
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
  // Keep a few candidates per order and a set of contested IDs, even if many
  // same-price orders share hundreds of possible charges.
  const seen = new Set<Id>();
  const contested = new Set<Id>();
  const candidates = waiting.map((order) => {
    const found = orderCandidates(order, txns, { merchants: byId, taken });
    for (const txn of found) {
      if (seen.has(txn.id)) contested.add(txn.id);
      seen.add(txn.id);
    }
    return {
      order,
      count: found.length,
      sole: found.length === 1 ? found[0]!.id : null,
      found: found.slice(0, PAIR_MAX + 1),
    };
  });
  const paired = pairByDay(candidates);
  const writes: [Id, OrderStatus, Id | null, string][] = [];
  for (const { order, count, sole } of candidates) {
    const matchedTransactionId =
      (sole && !contested.has(sole) ? sole : null) ?? paired.get(order.id) ?? null;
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
 * Amazon's file has an order as one entry; the extension has one per charge
 * when the card was charged in parts ("113-1/2582"). Both must not wait for the
 * same charge, and the charges are what the card shows, so the parts win: they
 * take the place of a whole order nobody settled, and a whole order arriving
 * after its parts is left out. A settled whole order keeps its parts out.
 */
async function withoutTwins(
  db: D1Database,
  source: OrderSource,
  incoming: readonly OrderImportItem[],
): Promise<{ orders: OrderImportItem[]; leftOut: number; replaced: Id[] }> {
  if (incoming.length === 0) return { orders: [], leftOut: 0, replaced: [] };
  const isPart = (id: string) => id !== orderNumber(id);
  const { results: savedParts } = await db
    .prepare(
      `SELECT DISTINCT substr(external_order_id, 1, instr(external_order_id, '/') - 1) AS number
       FROM orders WHERE source = ? AND instr(external_order_id, '/') > 0`,
    )
    .bind(source)
    .all<{ number: string }>();
  const inParts = new Set(savedParts.map((r) => r.number));
  const partsComing = new Set(
    incoming.filter((o) => isPart(o.externalOrderId)).map((o) => orderNumber(o.externalOrderId)),
  );
  const wholes = new Map<string, Order>();
  const numbers = [...partsComing];
  for (let i = 0; i < numbers.length; i += 90) {
    const chunk = numbers.slice(i, i + 90);
    const rows = await selectAll(
      db,
      ordersTable,
      `source = ? AND external_order_id IN (${chunk.map(() => '?').join(', ')})`,
      [source, ...chunk],
    );
    for (const r of rows) wholes.set(r.externalOrderId, r);
  }
  const orders = incoming.filter((o) => {
    const number = orderNumber(o.externalOrderId);
    if (!isPart(o.externalOrderId)) return !inParts.has(number) && !partsComing.has(number);
    const whole = wholes.get(number);
    return !whole || !SETTLED.includes(whole.status);
  });
  return {
    orders,
    leftOut: incoming.length - orders.length,
    replaced: [...wholes.values()].filter((o) => !SETTLED.includes(o.status)).map((o) => o.id),
  };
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
  const sent = new Map<string, OrderImportItem>();
  for (const o of incoming) sent.set(o.externalOrderId, o);
  const { orders, leftOut, replaced } = await withoutTwins(db, source, [...sent.values()]);
  const unique = new Map(orders.map((o) => [o.externalOrderId, o]));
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
    unchanged: leftOut,
    matched: 0,
    ambiguous: 0,
    unmatched: 0,
  };
  const writes: D1PreparedStatement[] = replaced.map((id) =>
    db
      .prepare(
        "DELETE FROM orders WHERE id = ? AND status IN ('unmatched', 'ambiguous', 'matched')",
      )
      .bind(id),
  );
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

// ---- What a charge paid for ----------------------------------------------------------

const BOUGHT_MAX = 300;

/**
 * What money was for, where something says it better than the bank does. For
 * the charges an order belongs to, and the lines an order was split into, it is
 * the item titles: the bank only knows the shop. For a Venmo payment it is the
 * note: a person gets paid for all sorts of things.
 */
export async function boughtFor(
  db: D1Database,
  txns: readonly Pick<
    Transaction,
    'id' | 'amount' | 'name' | 'rawName' | 'notes' | 'splitParentId' | 'userEditedFields'
  >[],
): Promise<Map<Id, string>> {
  const bought = new Map<Id, string>();
  const charges = [...new Set(txns.map((t) => t.splitParentId ?? t.id))];
  if (charges.length === 0) return bought;
  const orders = await selectAll(
    db,
    ordersTable,
    `status IN ('matched', 'applied')
     AND matched_transaction_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(charges)],
  );
  const byCharge = new Map(orders.map((o) => [o.matchedTransactionId!, o]));
  for (const t of txns) {
    const order = byCharge.get(t.splitParentId ?? t.id);
    if (!order) {
      const said = /venmo/i.test(t.rawName) ? venmoSays(t) : '';
      if (said) bought.set(t.id, said);
      continue;
    }
    if (t.splitParentId) {
      // A line of a split made by hand has the owner's own words, not an item's.
      if (order.status === 'applied') bought.set(t.id, oneLine(t.name));
      continue;
    }
    const items = itemsForCharge(order, -t.amount).map((i) => oneLine(i.title).slice(0, 100));
    bought.set(t.id, items.join('; ').slice(0, BOUGHT_MAX));
  }
  return bought;
}

/** "Priya Nair: pizza". The bank's own line for it only says "VENMO PAYMENT 1029384". */
function venmoSays(t: Pick<Transaction, 'name' | 'notes' | 'userEditedFields'>): string {
  const name = t.userEditedFields.includes('name') ? t.name : null;
  return oneLine([name, t.notes].filter(Boolean).join(': ')).slice(0, BOUGHT_MAX);
}

/** Text from a shop's page or a note, safe to put in one row of a list. */
const oneLine = (text: string) => text.replace(/[\s|]+/g, ' ').trim();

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
    transactionId?: string;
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
  if (q.transactionId !== undefined) {
    where.push('matched_transaction_id = ?');
    params.push(q.transactionId);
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
  await db.batch([
    updateStatement(db, ordersTable, { id }, { status: 'applied', updatedAt: now }),
    // Nobody picked these categories: they are the charge's own until the items decide.
    db
      .prepare(
        `UPDATE transactions SET category_source = 'ai' WHERE split_parent_id = ?
         AND category_source = 'user' AND user_edited_fields = '[]'`,
      )
      .bind(txn.id),
  ]);
  return {
    order: { ...order, status: 'applied', updatedAt: now },
    parent: split.parent,
    children: await linesOf(db, txn.id),
  };
}

export async function linesOf(db: D1Database, parentId: Id): Promise<Transaction[]> {
  return selectAll(db, transactionsTable, 'split_parent_id = ?', [parentId], 'created_at, id');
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
