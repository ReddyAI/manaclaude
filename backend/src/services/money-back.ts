import {
  expectedMoney,
  planMoneyBack,
  settleCredit,
  todayLocal,
  whyNoAnswer,
  whyNotBack,
  type Account,
  type Category,
  type CreditAnswer,
  type Id,
  type MinorUnits,
  type MoneyBack,
  type Transaction,
} from '@manaclaude/shared';
import {
  bulkInsertSpecs,
  bulkUpdateSpecs,
  runSpecs,
  toStatement,
  type StatementSpec,
} from '../db/bulk';
import { selectAll, selectOne } from '../db/table';
import { moneyBackTable } from '../db/tables';
import { badRequest, conflict, notFound } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { guardedWrite, transactionForWrite } from './account-writes';
import { matchTransfers, type MatchRunResult } from './matcher';
import { getSettings } from './settings';
import { getTransaction } from './transactions';

/**
 * Money that came back for a purchase: finding the two by themselves, and what
 * you say about them. How it counts is in the shared package (policy/treatment.ts).
 */

/** Two reads and up to four writes, whatever there is to link. */
export async function runMoneyBackMatcher(
  db: D1Database,
  loaded: {
    transactions: readonly Transaction[];
    accounts: readonly Account[];
    categories: readonly Category[];
  },
  today = todayLocal(),
): Promise<{ linked: number; suggested: number }> {
  const [moneyBack, { cardRewards }] = await Promise.all([
    selectAll(db, moneyBackTable),
    getSettings(db),
  ]);
  const plan = planMoneyBack({
    ...loaded,
    moneyBack,
    today,
    ...(cardRewards ? { cardRewards } : {}),
  });
  if (plan.length === 0) return { linked: 0, suggested: 0 };
  const now = nowIso();
  const rows = plan.map((p): MoneyBack => ({
    id: p.expectedId ?? newId('mb'),
    purchaseId: p.purchaseId,
    creditId: p.creditId,
    kind: p.kind,
    status: p.status,
    amount: p.amount,
    currency: p.currency,
    matchScore: p.score,
    matchedBy: 'matcher',
    createdAt: now,
    updatedAt: now,
  }));
  const arrived = new Set(plan.flatMap((p) => p.expectedId ?? []));
  const added = rows.filter((r) => !arrived.has(r.id));
  const linkedTo = rows.filter((r) => r.status === 'auto');
  await runSpecs(db, [
    // A credit that has its purchase now is no question any more.
    ...(linkedTo.length > 0
      ? [
          {
            sql: "DELETE FROM money_back WHERE status = 'suggested' AND credit_id IN (SELECT value FROM json_each(?))",
            params: [JSON.stringify(linkedTo.map((r) => r.creditId))],
            rows: linkedTo.length,
          },
        ]
      : []),
    // The unique indexes skip what another run stored first.
    ...bulkInsertSpecs(moneyBackTable, added, 'ignore'),
    ...(arrived.size > 0 ? [noLongerLate(rows.filter((r) => arrived.has(r.id)))] : []),
    ...bulkUpdateSpecs(
      moneyBackTable,
      rows
        .filter((r) => arrived.has(r.id))
        .map(({ id, creditId, status, amount, matchScore, updatedAt }) => ({
          key: { id },
          changes: { creditId, status, amount, matchScore, updatedAt },
        })),
    ),
  ]);
  return {
    linked: linkedTo.length,
    suggested: new Set(added.filter((r) => r.status === 'suggested').map((r) => r.creditId)).size,
  };
}

/** The alert that this money was late says nothing any more. */
const noLongerLate = (rows: readonly MoneyBack[]): StatementSpec => ({
  sql: "DELETE FROM alerts WHERE type = 'money_back' AND transaction_id IN (SELECT value FROM json_each(?))",
  params: [JSON.stringify(rows.map((r) => r.purchaseId))],
  rows: rows.length,
});

export interface MatchersResult extends MatchRunResult {
  /** Entries that were tied to their purchase, and those it asks about. */
  moneyBack: { linked: number; suggested: number };
}

/** Transfers between your accounts first; what is left over can be money back. */
export async function runMatchers(db: D1Database, today?: string): Promise<MatchersResult> {
  const { loaded, ...result } = await matchTransfers(db);
  return { ...result, moneyBack: await runMoneyBackMatcher(db, loaded, today) };
}

/** What is stored about an entry that money came in with. */
const rowsOf = (db: D1Database, creditId: Id): Promise<MoneyBack[]> =>
  selectAll(db, moneyBackTable, 'credit_id = ?', [creditId], 'created_at, id');

/** Another run or tap got there first. */
function asConflict(error: unknown): never {
  if (error instanceof Error && error.message.includes('UNIQUE constraint failed'))
    throw conflict('This was changed at the same time. Reload before trying again.');
  throw error;
}

/**
 * Says what money that came in is for. Any earlier answer makes way: a purchase
 * you change away from is kept as turned down.
 */
export async function answerCredit(
  db: D1Database,
  creditId: Id,
  answer: CreditAnswer,
): Promise<MoneyBack[]> {
  const { txn: credit, check } = await transactionForWrite(db, creditId);
  const why = whyNoAnswer(credit);
  if (why) throw badRequest(why);
  let rows = await rowsOf(db, creditId);
  if ('purchaseId' in answer) {
    const purchase = await wholePurchase(db, answer.purchaseId);
    const others = (await rowsFor(db, purchase.id)).filter((m) => m.creditId !== creditId);
    const whyNot = whyNotBack(purchase, credit.amount, credit.currency, others);
    if (whyNot) throw badRequest(whyNot);
    answer = { ...answer, purchaseId: purchase.id };
    rows = [...rows, ...others];
  }
  const now = nowIso();
  const { row, gone, refused, arrived } = settleCredit(credit, answer, rows, {
    id: newId('mb'),
    now,
  });
  await guardedWrite(
    db,
    [check],
    [
      db
        .prepare('DELETE FROM money_back WHERE id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(gone)),
      db
        .prepare(
          `UPDATE money_back SET status = 'rejected', matched_by = 'user', updated_at = ?
          WHERE id IN (SELECT value FROM json_each(?))`,
        )
        .bind(now, JSON.stringify(refused)),
      ...bulkInsertSpecs(moneyBackTable, [row], 'upsert').map((s) => toStatement(db, s)),
      ...(arrived ? [toStatement(db, noLongerLate([arrived]))] : []),
      db
        .prepare(
          'UPDATE transactions SET reviewed = 1, reviewed_at = ?1, updated_at = ?1 WHERE id = ?2 AND reviewed = 0',
        )
        .bind(now, creditId),
    ],
  ).catch(asConflict);
  return rowsOf(db, creditId);
}

/** What is stored for a purchase. */
const rowsFor = (db: D1Database, purchaseId: Id): Promise<MoneyBack[]> =>
  selectAll(db, moneyBackTable, 'purchase_id = ?', [purchaseId]);

/** Any part of a purchase stands for the whole. */
async function wholePurchase(db: D1Database, id: Id): Promise<Transaction> {
  const found = await getTransaction(db, id);
  const whole = found?.splitParentId ? await getTransaction(db, found.splitParentId) : found;
  if (!whole) throw notFound('Purchase not found.');
  return whole;
}

/**
 * Takes back what was said or found about an entry, so it counts as it did
 * before. The purchase is kept as turned down and is not proposed again.
 */
export async function releaseCredit(db: D1Database, creditId: Id): Promise<MoneyBack[]> {
  const credit = await getTransaction(db, creditId);
  if (!credit) throw notFound('Transaction not found.');
  const rows = await rowsOf(db, creditId);
  const isNone = rows.some((m) => m.purchaseId === null && m.status === 'rejected');
  if (!isNone && !rows.some((m) => m.status === 'auto' || m.status === 'confirmed'))
    throw badRequest('This entry is not linked to a purchase.');
  await db.batch([
    isNone
      ? db
          .prepare('DELETE FROM money_back WHERE credit_id = ? AND purchase_id IS NULL')
          .bind(creditId)
      : db
          .prepare(
            `UPDATE money_back SET status = 'rejected', matched_by = 'user', updated_at = ?
            WHERE credit_id = ? AND status IN ('auto', 'confirmed')`,
          )
          .bind(nowIso(), creditId),
  ]);
  return rowsOf(db, creditId);
}

/** Money that will come for a purchase: a clipped offer, a promised refund. */
export async function expectMoneyBack(
  db: D1Database,
  purchaseId: Id,
  input: { amount: MinorUnits; kind?: 'offer' | 'refund' },
): Promise<MoneyBack> {
  const purchase = await wholePurchase(db, purchaseId);
  const whyNot = whyNotBack(
    purchase,
    input.amount,
    purchase.currency,
    await rowsFor(db, purchase.id),
    true,
  );
  if (whyNot) throw badRequest(whyNot);
  const row = expectedMoney(purchase, input, { id: newId('mb'), now: nowIso() });
  await runSpecs(db, bulkInsertSpecs(moneyBackTable, [row]));
  return row;
}

/** It isn't coming after all. */
export async function cancelExpected(db: D1Database, id: Id): Promise<void> {
  const row = await selectOne(db, moneyBackTable, 'id = ?', [id]);
  if (!row) throw notFound('No such expected money.');
  if (row.status !== 'expected')
    throw conflict('This money has arrived already. Reload before trying again.');
  await runSpecs(db, [
    { sql: "DELETE FROM money_back WHERE id = ? AND status = 'expected'", params: [id], rows: 1 },
    noLongerLate([row]),
  ]);
}
