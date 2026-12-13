import { z } from 'zod';
import { ACCOUNT_TYPES } from '@manaclaude/shared';
import { insertStatement, updateStatement } from '../db/table';
import { accountsTable, balanceSnapshotsTable } from '../db/tables';
import { badRequest, conflict, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { currentBalanceSchema, openingBalanceSchema, checkBalanceDates } from './accounts';
import { accountForWrite, accountStateSql, guardedWrite, versionOf } from './account-writes';

export const accountPatchSchema = z
  .object({
    expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
    name: z.string().trim().min(1).max(100).optional(),
    type: z.enum(ACCOUNT_TYPES).optional(),
    currentBalance: currentBalanceSchema.optional(),
    openingBalance: openingBalanceSchema.optional(),
    isDefaultCash: z.literal(true).optional(),
    includeInNetWorth: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 1, 'Supply at least one change.');

export async function accountDetail(db: D1Database, id: string) {
  const snapshot = await accountForWrite(db, id);
  if (!snapshot) throw notFound('Account not found.');
  return { account: snapshot.account, version: await versionOf(snapshot.check.state) };
}

export async function patchAccount(
  db: D1Database,
  id: string,
  patch: z.infer<typeof accountPatchSchema>,
  clock: () => Date = () => new Date(),
) {
  const { account, version } = await accountDetail(db, id);
  if (account.connectionId !== null || account.externalId !== null)
    throw conflict('Provider accounts cannot be edited here.', 'account_connected');
  if (patch.expectedVersion !== version)
    throw conflict('Account changed. Reload it before saving.', 'account_changed');
  if (patch.type && (patch.type === 'cash') !== (account.type === 'cash'))
    throw conflict(
      'Cash accounts cannot be converted to or from another kind.',
      'account_kind_conflict',
    );
  if (patch.type && patch.type !== account.type) {
    const investments = await db
      .prepare(
        `SELECT EXISTS(SELECT 1 FROM holdings WHERE account_id = ?1)
      OR EXISTS(SELECT 1 FROM investment_activities WHERE account_id = ?1) AS present`,
      )
      .bind(id)
      .first<number>('present');
    if (investments)
      throw conflict(
        'An account with investment records cannot change kind.',
        'account_kind_conflict',
      );
  }
  const known =
    patch.currentBalance === undefined
      ? (account.manualBalance?.currentKnown ?? true)
      : patch.currentBalance !== null;
  const include = patch.includeInNetWorth ?? (known ? account.includeInNetWorth : false);
  if (!known && include)
    throw badRequest('A known current balance is required for net worth.', 'invalid_body');
  if (patch.isDefaultCash && (account.type !== 'cash' || account.hidden))
    throw badRequest('Choose a visible cash wallet.', 'invalid_body');
  const time = clock();
  checkBalanceDates(time, patch.currentBalance, patch.openingBalance);
  const prior = account.manualBalance?.openingBalance;
  const opening = patch.openingBalance === undefined ? prior : patch.openingBalance;
  const currentDay = known
    ? (patch.currentBalance?.asOf ?? account.balanceAsOf).slice(0, 10)
    : null;
  if (opening && currentDay && opening.date > currentDay)
    throw badRequest('Opening balance cannot be dated after the current balance.', 'invalid_body');
  // Monotonic even with two edits under the same injected/millisecond clock.
  const now = nowIso(new Date(Math.max(time.getTime(), Date.parse(account.updatedAt) + 1)));
  const changes = {
    name: patch.name ?? account.name,
    ...(patch.isDefaultCash ? { isDefaultCash: true } : {}),
    ...(patch.openingBalance !== undefined ? { openedOn: opening?.date ?? null } : {}),
    type: patch.type ?? account.type,
    includeInNetWorth: include,
    ...(patch.currentBalance !== undefined
      ? {
          balance: patch.currentBalance?.amount ?? 0,
          balanceAsOf: patch.currentBalance?.asOf ?? now,
          availableBalance: null,
        }
      : {}),
    updatedAt: now,
  };
  const writes = [updateStatement(db, accountsTable, { id }, changes)];
  if (patch.isDefaultCash)
    writes.unshift(
      db
        .prepare(
          `UPDATE accounts SET is_default_cash=0, updated_at=? WHERE type='cash' AND currency=? AND id<>?
      AND connection_id IS NULL AND external_id IS NULL AND is_default_cash=1`,
        )
        .bind(now, account.currency, id),
    );
  if (patch.openingBalance !== undefined) {
    // Preserve the original creation request and every independent balance reading.
    // A legacy account without creation metadata gets an internal, non-client key.
    writes.push(
      db
        .prepare(
          `INSERT INTO manual_account_details
      (account_id,idempotency_key,request_hash,current_balance_known,opening_balance,opening_date)
      VALUES (?,?,'',?,?,?) ON CONFLICT(account_id) DO UPDATE SET
        opening_balance=excluded.opening_balance,opening_date=excluded.opening_date`,
        )
        .bind(
          id,
          'internal:opening:' + id,
          Number(known),
          opening?.amount ?? null,
          opening?.date ?? null,
        ),
    );
    const previousCurrent =
      account.manualBalance?.currentKnown === false ? null : account.balanceAsOf.slice(0, 10);
    if (prior && prior.date !== previousCurrent)
      writes.push(
        db
          .prepare(
            'DELETE FROM balance_snapshots WHERE account_id=? AND date=? AND balance=? AND currency=?',
          )
          .bind(id, prior.date, prior.amount, account.currency),
      );
    if (opening && opening.date !== currentDay)
      writes.push(
        insertStatement(
          db,
          balanceSnapshotsTable,
          {
            accountId: id,
            date: opening.date,
            balance: opening.amount,
            currency: account.currency,
          },
          'ignore',
        ),
      );
  }
  if (patch.currentBalance !== undefined) {
    writes.push(
      db
        .prepare(
          `INSERT INTO manual_balance_overrides (account_id, current_balance_known, cash_generation)
      VALUES (?, ?, 1) ON CONFLICT(account_id) DO UPDATE SET
      current_balance_known = excluded.current_balance_known,
      cash_generation = manual_balance_overrides.cash_generation + 1`,
        )
        .bind(id, Number(known)),
    );
    if (patch.currentBalance)
      writes.push(
        insertStatement(
          db,
          balanceSnapshotsTable,
          {
            accountId: id,
            date: patch.currentBalance.asOf.slice(0, 10),
            balance: patch.currentBalance.amount,
            currency: account.currency,
          },
          'upsert',
        ),
      );
    // Incrementing the generation retires earlier cash effects in constant row
    // work. No history scan/rewrite is needed to establish an explicit baseline.
  }
  const state = await db.prepare(accountStateSql).bind(id).first<string>('state');
  if (!state || (await versionOf(state)) !== version)
    throw conflict('Account changed. Reload it before saving.', 'account_changed');
  const checks = [{ sql: accountStateSql, id, state }];
  if (patch.type && patch.type !== account.type)
    checks.push({
      sql: `SELECT CASE WHEN EXISTS (SELECT 1 FROM holdings WHERE account_id = ?1)
      OR EXISTS (SELECT 1 FROM investment_activities WHERE account_id = ?1)
      THEN 'blocked' ELSE 'clear' END`,
      id,
      state: 'clear',
    });
  await guardedWrite(db, checks, writes);
  return accountDetail(db, id);
}
