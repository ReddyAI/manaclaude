import type { Transaction } from '@manaclaude/shared';
import { updateStatement } from '../db/table';
import { accountsTable } from '../db/tables';
import { conflict } from '../util/errors';
import { nowIso } from '../util/ids';
import { accountStateSql } from './account-writes';

export function handEntered(txn: Transaction) {
  return (
    txn.source === 'manual' &&
    !txn.connectionId &&
    !txn.externalId &&
    !txn.pendingExternalId &&
    !txn.importId &&
    !txn.importFingerprint &&
    !txn.splitParentId &&
    !txn.isSplitParent &&
    !txn.transferLinkId
  );
}

export interface CashEffect {
  amount: number | null;
  generation: number | null;
  current_generation: number;
}

/** Older entries are already included in a user-supplied balance. */
export function cashImpact(txn: Transaction, effect: CashEffect): number | null {
  if ((effect.generation ?? 0) < effect.current_generation) return null;
  const amount =
    effect.generation !== null
      ? effect.amount
      : txn.userEditedFields.includes('amount')
        ? null
        : txn.amount;
  if (amount === null)
    throw conflict(
      'The original balance effect is unknown. Set the cash account’s current balance first, then retry.',
      'cash_balance_unknown',
    );
  return amount;
}

/** Commit the new signed effect and wallet balance in the transaction edit's guarded batch. */
export async function cashAmountEdit(
  db: D1Database,
  txn: Transaction,
  amount: number,
  now: string,
) {
  if (!handEntered(txn)) return;
  const row = await db
    .prepare(
      `SELECT a.balance, a.updated_at, (${accountStateSql}) AS state,
    COALESCE(b.current_balance_known, 1) AS known, COALESCE(b.cash_generation, 0) AS current_generation,
    e.amount, e.generation FROM accounts a
    LEFT JOIN manual_balance_overrides b ON b.account_id = a.id
    LEFT JOIN cash_entry_effects e ON e.transaction_id = ?2
    WHERE a.id = ?1 AND a.type = 'cash' AND a.connection_id IS NULL AND a.external_id IS NULL`,
    )
    .bind(txn.accountId, txn.id)
    .first<CashEffect & { balance: number; updated_at: string; state: string; known: number }>();
  if (!row) return;
  const check = { sql: accountStateSql, id: txn.accountId, state: row.state };
  const impact = row.known ? cashImpact(txn, row) : null;
  if (impact === null) return { check, statements: [] };
  // The intermediate difference can be larger than a safe integer.
  const balance = Number(BigInt(row.balance) - BigInt(impact) + BigInt(amount));
  if (!Number.isSafeInteger(balance))
    throw conflict(
      'Editing this entry would exceed the safe balance range.',
      'cash_balance_overflow',
    );
  const updatedAt = nowIso(new Date(Math.max(Date.parse(now), Date.parse(row.updated_at) + 1)));
  return {
    check,
    statements: [
      updateStatement(
        db,
        accountsTable,
        { id: txn.accountId },
        { balance, updatedAt, balanceAsOf: updatedAt },
      ),
      db
        .prepare(
          `INSERT INTO cash_entry_effects (transaction_id, account_id, amount, generation)
      VALUES (?, ?, ?, ?) ON CONFLICT(transaction_id) DO UPDATE SET amount = excluded.amount`,
        )
        .bind(txn.id, txn.accountId, amount, row.current_generation),
    ],
  };
}
