import {
  classifyAccountType,
  type Account,
  type ImportPreview,
  type ParseResult,
  type ParsedAccount,
} from '@manaclaude/shared';
import type { StatementSpec } from '../db/bulk';
import { getAccount } from '../services/accounts';
import type { SafeImportPreview } from './safety';

/**
 * The closing balance of a statement. An account kept by hand has only the
 * balance someone gave it, so a newer statement brings it up to date.
 */

/** Midday, so it is that day wherever you are. */
export const middayOf = (date: string) => `${date}T12:00:00.000Z`;

/** What the account had, to put back when the import is undone. */
export interface BalanceBefore {
  amount: number;
  asOf: string;
  /** False: you had said you don't know it. */
  known: boolean;
}

/**
 * The balance saving would give the account, or null when it stays as it is.
 * A debt's statement writes what is owed its own way, and a wallet's balance
 * follows its own entries, so neither is touched.
 */
export function closingBalance(
  parsed: ParseResult,
  check: ImportPreview['statementCheck'],
  accountOf: (info: ParsedAccount) => Account | null | undefined,
): ImportPreview['balance'] | null {
  const [info, another] = parsed.accounts;
  if (!info || another || info.balance === null || !info.balanceDate) return null;
  // One that doesn't add up was read wrong somewhere.
  if (check && (check.openingBalance === null || !check.balances)) return null;
  const account = accountOf(info);
  if (!account || account.connectionId || account.externalId || account.type === 'cash')
    return null;
  if (classifyAccountType(account.type) === 'liability') return null;
  if (info.currency && info.currency !== account.currency) return null;
  if (middayOf(info.balanceDate) <= account.balanceAsOf) return null;
  return {
    accountId: account.id,
    amount: info.balance,
    currency: account.currency,
    date: info.balanceDate,
  };
}

/** Looks at the account again, and writes down what it had. */
export async function takeBalance(db: D1Database, preview: SafeImportPreview): Promise<void> {
  if (!preview.balance) return;
  const account = await getAccount(db, preview.balance.accountId);
  if (account.connectionId || middayOf(preview.balance.date) <= account.balanceAsOf) {
    delete preview.balance;
    return;
  }
  preview.balanceBefore = {
    amount: account.balance,
    asOf: account.balanceAsOf,
    known: account.manualBalance?.currentKnown !== false,
  };
}

export function balanceSpecs(preview: SafeImportPreview, now: string): StatementSpec[] {
  const { balance, balanceBefore: before } = preview;
  if (!balance || !before) return [];
  return [
    {
      sql: `UPDATE accounts SET balance = ?, balance_as_of = ?, updated_at = ?
        WHERE id = ? AND balance = ? AND balance_as_of = ?`,
      params: [
        balance.amount,
        middayOf(balance.date),
        now,
        balance.accountId,
        before.amount,
        before.asOf,
      ],
      rows: 1,
    },
    ...(before.known
      ? []
      : [
          {
            sql: `INSERT INTO manual_balance_overrides (account_id, current_balance_known)
              VALUES (?, 1) ON CONFLICT(account_id) DO UPDATE SET current_balance_known = 1`,
            params: [balance.accountId],
            rows: 1,
          },
        ]),
  ];
}

/** Only while the account still has what the import gave it. */
export function undoBalanceStatements(
  db: D1Database,
  preview: SafeImportPreview | null,
  now: string,
): D1PreparedStatement[] {
  const { balance, balanceBefore: before } = preview ?? {};
  if (!balance || !before) return [];
  const same = 'id = ? AND balance = ? AND balance_as_of = ?';
  const given = [balance.accountId, balance.amount, middayOf(balance.date)];
  return [
    ...(before.known
      ? []
      : [
          db
            .prepare(
              `UPDATE manual_balance_overrides SET current_balance_known = 0
              WHERE account_id IN (SELECT id FROM accounts WHERE ${same})`,
            )
            .bind(...given),
        ]),
    db
      .prepare(`UPDATE accounts SET balance = ?, balance_as_of = ?, updated_at = ? WHERE ${same}`)
      .bind(before.amount, before.asOf, now, ...given),
  ];
}
