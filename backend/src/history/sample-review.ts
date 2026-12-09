import { z } from 'zod';
import { bulkInsertSpecs } from '../db/bulk';
import { selectAll, selectOne } from '../db/table';
import { accountsTable, transactionsTable } from '../db/tables';
import { getTransaction, makeTransaction } from '../services/transactions';
import { badRequest, conflict, notFound } from '../util/errors';
import { bankOwns, isBankAccount, isMonefy, monefyCandidates } from './model';
import { bankReviewsTable, queueBankReview } from './reviews';
import { historyGuards, historySnapshot, readPolicy, writeHistory } from './store';

export const sampleReviewSchema = z
  .object({
    monefyTransactionId: z.string().min(1).max(200),
    externalId: z.string().min(1).max(200),
    date: z.iso.date(),
    rawName: z.string().trim().min(1).max(200),
  })
  .strict();

/** Make the same pending proposal as a sync, using a Monefy purchase in the local fixture. */
export async function seedBankReview(
  db: D1Database,
  input: z.infer<typeof sampleReviewSchema>,
  now: string,
) {
  const snapshot = await historySnapshot(db);
  const state = await readPolicy(db);
  const source = await getTransaction(db, input.monefyTransactionId);
  if (!source) throw notFound('Sample Monefy transaction not found.');
  const account = await selectOne(db, accountsTable, 'id = ?', [source.accountId]);
  if (
    !isMonefy(source) ||
    source.splitParentId ||
    !account ||
    !isBankAccount(account) ||
    bankOwns(state.policy, account, input.date) === false
  )
    throw badRequest(
      'Choose a Monefy transaction in a connected bank account and a bank posting date.',
    );
  const transaction = makeTransaction(
    {
      accountId: account.id,
      connectionId: account.connectionId,
      source: 'connector',
      date: input.date,
      externalId: input.externalId,
      rawName: input.rawName,
      amount: source.amount,
      currency: source.currency,
    },
    now,
  );
  const nearby = await selectAll(
    db,
    transactionsTable,
    "account_id = ? AND date BETWEEN date(?, '-3 days') AND date(?, '+3 days')",
    [account.id, input.date, input.date],
  );
  const candidates = monefyCandidates(transaction, nearby);
  if (!candidates.some((t) => t.id === source.id))
    throw badRequest('The posting date must be within three days of the selected purchase.');
  const review = await queueBankReview(transaction, candidates, now);
  const existing = await selectOne(
    db,
    bankReviewsTable,
    'account_id = ? AND connection_id = ? AND external_id = ?',
    [account.id, account.connectionId, input.externalId],
  );
  if (existing) {
    if (existing.signature !== review.signature)
      throw conflict('A different review already uses this bank identity.');
    return {
      id: existing.id,
      transactionId: existing.payload.id,
      status: existing.status,
      created: false,
    };
  }
  if (
    await db
      .prepare('SELECT 1 FROM transactions WHERE account_id = ? AND external_id = ?')
      .bind(account.id, input.externalId)
      .first()
  )
    throw conflict('A saved transaction already uses this bank identity.');
  const [guard, release] = historyGuards(state.version, snapshot);
  await writeHistory(db, [guard, ...bulkInsertSpecs(bankReviewsTable, [review]), release]);
  return { id: review.id, transactionId: transaction.id, status: review.status, created: true };
}
