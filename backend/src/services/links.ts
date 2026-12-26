import { impliedRateOf, type Id, type TransferLink } from '@manaclaude/shared';
import { insertStatement, selectAll, selectOne, updateStatement } from '../db/table';
import { accountsTable, transferLinksTable } from '../db/tables';
import { ApiError, badRequest, conflict, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { linkFromCandidate } from './matcher';
import { guardedWrite } from './account-writes';
import { endMoneyBack } from './money-back-links';
import { getTransaction } from './transactions';

export function getLink(db: D1Database, id: Id): Promise<TransferLink | null> {
  return selectOne(db, transferLinksTable, 'id = ?', [id]);
}

export function listLinks(
  db: D1Database,
  status?: TransferLink['status'],
): Promise<TransferLink[]> {
  return status
    ? selectAll(db, transferLinksTable, 'status = ?', [status], 'created_at DESC')
    : selectAll(db, transferLinksTable, '', [], 'created_at DESC');
}

const markKindEdited = `CASE WHEN EXISTS (SELECT 1 FROM json_each(user_edited_fields) WHERE value = 'kind')
  THEN user_edited_fields ELSE json_insert(user_edited_fields, '$[#]', 'kind') END`;

/** A stale suggestion must never activate after either side was edited, split or linked. */
async function activate(
  db: D1Database,
  link: TransferLink,
  previous: TransferLink | null,
): Promise<TransferLink> {
  const now = nowIso();
  const confirmed: TransferLink = {
    ...link,
    status: 'confirmed',
    matchedBy: 'user',
    updatedAt: now,
  };
  const { outTransactionId: out, inTransactionId: into } = link;
  const checks = [
    {
      sql: `SELECT count(*) || '' FROM transactions t JOIN json_each(?1) j
        ON t.id = json_extract(j.value, '$[0]')
        WHERE t.amount = json_extract(j.value, '$[1]') AND t.currency = json_extract(j.value, '$[2]')
          AND t.transfer_link_id IS json_extract(j.value, '$[3]')
          AND t.is_split_parent = 0 AND t.split_parent_id IS NULL`,
      id: JSON.stringify([
        [out, -link.outAmount, link.outCurrency, previous?.status === 'auto' ? link.id : null],
        [into, link.inAmount, link.inCurrency, previous?.status === 'auto' ? link.id : null],
      ]),
      state: '2',
    },
  ];
  if (previous)
    checks.push({
      sql: 'SELECT status FROM transfer_links WHERE id = ?1',
      id: link.id,
      state: previous.status,
    });
  // Money between your own accounts came back for no purchase.
  const ended = await endMoneyBack(db, [out, into], now);
  try {
    await guardedWrite(db, checks, [
      previous
        ? updateStatement(db, transferLinksTable, { id: link.id }, confirmed)
        : insertStatement(db, transferLinksTable, confirmed),
      db
        .prepare(
          `UPDATE transactions SET transfer_link_id = ?1, kind_before_confirmation = kind,
        kind = ?2, reviewed = 1, reviewed_at = ?3, updated_at = ?3, user_edited_fields = ${markKindEdited}
        WHERE id IN (?4, ?5)`,
        )
        .bind(link.id, link.kind === 'atm_withdrawal' ? 'transfer' : link.kind, now, out, into),
      db
        .prepare(
          `DELETE FROM transfer_links WHERE status = 'suggested'
        AND (out_transaction_id IN (?1, ?2) OR in_transaction_id IN (?1, ?2))`,
        )
        .bind(out, into),
      ...ended,
    ]);
  } catch (error) {
    if (
      (error instanceof ApiError && error.code === 'account_changed') ||
      (error instanceof Error &&
        error.message.includes('UNIQUE constraint failed: transfer_links.'))
    )
      throw conflict(
        'One side of this transfer has changed or is already linked. Reload before trying again.',
      );
    throw error;
  }
  return confirmed;
}

/** Confirms a suggested (or auto) link. */
export async function confirmLink(db: D1Database, id: Id): Promise<TransferLink> {
  const link = await getLink(db, id);
  if (!link) throw notFound('No such transfer link.');
  if (link.status === 'confirmed') return link;
  if (link.status === 'rejected') throw conflict('This pair was unlinked; link it again by hand.');
  return activate(db, link, link);
}

/**
 * Unlinks (or turns down a suggestion). The pair stays stored as rejected so
 * the matcher never proposes it again.
 */
export async function rejectLink(db: D1Database, id: Id): Promise<TransferLink> {
  const link = await getLink(db, id);
  if (!link) throw notFound('No such transfer link.');
  const now = nowIso();
  await guardedWrite(
    db,
    [{ sql: 'SELECT status FROM transfer_links WHERE id = ?1', id, state: link.status }],
    [
      db
        .prepare('UPDATE transfer_links SET status = ?, updated_at = ? WHERE id = ?')
        .bind('rejected', now, id),
      db
        .prepare(
          `UPDATE transactions SET transfer_link_id = NULL, updated_at = ?, kind_before_confirmation = NULL,
          kind = 'regular', reviewed = 0, reviewed_at = NULL, user_edited_fields = ${markKindEdited},
          category_id = CASE WHEN c.kind = 'transfer' THEN NULL ELSE category_id END,
          category_source = CASE WHEN c.kind = 'transfer' THEN NULL ELSE category_source END,
          ai_category_confidence = CASE WHEN c.kind = 'transfer' THEN NULL ELSE ai_category_confidence END
          FROM (SELECT t.id AS txn_id, cat.kind FROM transactions t LEFT JOIN categories cat ON cat.id = t.category_id
            WHERE t.transfer_link_id = ?) c WHERE transactions.id = c.txn_id`,
        )
        .bind(now, id),
    ],
  );
  return { ...link, status: 'rejected', updatedAt: now };
}

/** Links two transactions by hand (A's "Link" action, MCP link_transfer). */
export async function linkManually(db: D1Database, aId: Id, bId: Id): Promise<TransferLink> {
  const [a, b] = await Promise.all([getTransaction(db, aId), getTransaction(db, bId)]);
  if (!a || !b) throw notFound('Transaction not found.');
  if (a.isSplitParent || b.isSplitParent || a.splitParentId || b.splitParentId)
    throw badRequest('Undo the split before linking these transactions.', 'invalid_split');
  if (a.accountId === b.accountId) throw badRequest('Both sides are in the same account.');
  if (Math.sign(a.amount) === Math.sign(b.amount) || a.amount === 0 || b.amount === 0) {
    throw badRequest('A transfer needs money out of one account and into another.');
  }
  if (a.transferLinkId || b.transferLinkId) throw conflict('One side is already linked.');
  const out = a.amount < 0 ? a : b;
  const into = a.amount < 0 ? b : a;
  const accounts = await selectAll(db, accountsTable, 'id IN (?, ?)', [
    out.accountId,
    into.accountId,
  ]);
  const inAcc = accounts.find((x) => x.id === into.accountId);
  const kind =
    inAcc?.type === 'credit_card'
      ? 'card_payment'
      : inAcc?.type === 'loan' || inAcc?.type === 'mortgage'
        ? 'loan_payment'
        : inAcc?.type === 'brokerage' || inAcc?.type === 'retirement'
          ? 'investment_contribution'
          : inAcc?.type === 'cash' && accounts.find((x) => x.id === out.accountId)?.type !== 'cash'
            ? 'atm_withdrawal'
            : 'transfer';
  const existing = await selectOne(
    db,
    transferLinksTable,
    'out_transaction_id = ? AND in_transaction_id = ?',
    [out.id, into.id],
  );
  const link = linkFromCandidate(
    {
      out,
      in: into,
      kind,
      score: null,
      impliedRate: impliedRateOf(out.amount, out.currency, into.amount, into.currency),
    },
    'confirmed',
    'user',
    nowIso(),
  );
  if (existing) {
    if (existing.status === 'confirmed' || existing.status === 'auto')
      throw conflict('One side is already linked.');
    link.id = existing.id;
    link.createdAt = existing.createdAt;
  }
  return activate(db, link, existing);
}
