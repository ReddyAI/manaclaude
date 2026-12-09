import type { Account, ImportFormat, ImportPreviewRow } from '@manaclaude/shared';
import { bankOwns, effectivePolicy, sourcePeriods, type PolicyState } from './model';

/** Actual and Sure are personal-finance exports and carry no bank provenance. */
export function isBankStatement(format: ImportFormat): boolean {
  return format === 'csv' || format === 'ofx' || format === 'qif' || format === 'pdf';
}

export interface ImportHistoryReview {
  version: number;
  excludedCount: number;
  excludedRows: (ImportPreviewRow & {
    exclusionReason: 'bank_cutoff' | 'replacement_month' | 'monefy_period';
  })[];
  excludedTotals: {
    accountId: string;
    currency: string;
    count: number;
    inflow: number;
    outflow: number;
  }[];
  accounts: { accountId: string; periods: ReturnType<typeof sourcePeriods> }[];
}
export function filterMonefyRows(
  rows: ImportPreviewRow[],
  accounts: Account[],
  state: PolicyState,
) {
  const included: ImportPreviewRow[] = [];
  const excluded: ImportHistoryReview['excludedRows'] = [];
  for (const row of rows) {
    const account = accounts.find((a) => a.id === row.accountId);
    if (account && bankOwns(state.policy, account, row.date) === true) {
      const rule = effectivePolicy(state.policy, account)!;
      excluded.push({
        ...row,
        exclusionReason:
          rule.cutoff && row.date >= rule.cutoff ? 'bank_cutoff' : 'replacement_month',
      });
    } else included.push(row);
  }
  return { rows: included, review: reviewOf(rows, excluded, accounts, state) };
}

/**
 * A bank statement (CSV, OFX, QIF or PDF) is the bank's own record. In a
 * connected bank or card account under History sources, its rows on dates
 * Monefy owns are left out, as a bank sync leaves them out, so they are not
 * counted twice next to the Monefy entries. Rows on dates the bank owns (after
 * the cutoff, and whole replacement months the connection may not reach) are
 * kept and go through the usual duplicate review. No review when no row is in
 * an account a saved policy governs.
 */
export function filterStatementRows(
  format: ImportFormat,
  rows: ImportPreviewRow[],
  accounts: Account[],
  state: PolicyState,
): { rows: ImportPreviewRow[]; review: ImportHistoryReview | null } {
  const included: ImportPreviewRow[] = [];
  const excluded: ImportHistoryReview['excludedRows'] = [];
  if (!isBankStatement(format)) return { rows, review: null };
  let governed = false;
  for (const row of rows) {
    const account = row.accountId ? accounts.find((a) => a.id === row.accountId) : undefined;
    const owns = account ? bankOwns(state.policy, account, row.date) : null;
    if (owns !== null) governed = true;
    if (owns === false) excluded.push({ ...row, exclusionReason: 'monefy_period' });
    else included.push(row);
  }
  if (!governed) return { rows, review: null };
  return { rows: included, review: reviewOf(rows, excluded, accounts, state) };
}

function reviewOf(
  rows: ImportPreviewRow[],
  excluded: ImportHistoryReview['excludedRows'],
  accounts: Account[],
  state: PolicyState,
): ImportHistoryReview {
  const totals = new Map<string, ImportHistoryReview['excludedTotals'][number]>();
  for (const row of excluded) {
    const key = `${row.accountId}:${row.currency}`;
    const t = totals.get(key) ?? {
      accountId: row.accountId!,
      currency: row.currency!,
      count: 0,
      inflow: 0,
      outflow: 0,
    };
    t.count++;
    if (row.amount > 0) t.inflow += row.amount;
    else t.outflow -= row.amount;
    totals.set(key, t);
  }
  return {
    version: state.version,
    excludedCount: excluded.length,
    excludedRows: excluded,
    excludedTotals: [...totals.values()],
    accounts: accounts
      .filter((a) => rows.some((r) => r.accountId === a.id))
      .map((a) => ({ accountId: a.id, periods: sourcePeriods(state.policy, a) })),
  };
}
