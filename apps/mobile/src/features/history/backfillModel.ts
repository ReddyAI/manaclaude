import { getConnector } from '@manaclaude/connectors/registry';
import {
  formatMonth,
  type Account,
  type AccountHistory,
  type BankBackfillDisposition,
  type BankBackfillResponse,
  type BankBackfillRow,
  type Connection,
  type CurrencyCode,
  type MinorUnits,
  type YearMonth,
} from '@manaclaude/shared';
import { isGoverned } from './historyModel';

/**
 * Fetching one saved replacement month from the bank (Codex's PR #41): which
 * months can be asked for, what the Worker's preview says in plain words, and
 * what each refusal means. The Worker decides everything; this only explains.
 */

/** The connectors the Worker can ask for one past month. */
export const BACKFILL_CONNECTORS: ReadonlySet<string> = new Set(['sophtron', 'simplefin']);

export interface FetchOptions {
  /** Saved replacement months that are over, newest first. */
  months: YearMonth[];
  /** Saved replacement months that are not over yet, oldest first. */
  waiting: YearMonth[];
  /** Why none of this account's saved months can be fetched; null when nothing needs saying. */
  blocked: string | null;
  /** The provider's name ("SimpleFIN"), when the connection is known. */
  provider: string | null;
  /** The connection can fetch a past month now (Sophtron or SimpleFIN, not needing repair). */
  canFetch: boolean;
}

const NONE: FetchOptions = {
  months: [],
  waiting: [],
  blocked: null,
  provider: null,
  canFetch: false,
};

/** "YYYY-MM", the shape both routes accept. */
export function isMonth(s: string): s is YearMonth {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

/**
 * What can be fetched for one account: only months in the saved policy (not
 * the draft on screen), only months that are over, and only through Sophtron
 * or SimpleFIN. A connection that needs repair is already said on the card.
 */
export function fetchOptions(
  account: Pick<Account, 'type' | 'connectionId'>,
  connection: Pick<Connection, 'connectorId'> | undefined,
  saved: AccountHistory | undefined,
  today: string,
): FetchOptions {
  if (!isGoverned(account)) return NONE;
  const provider = connection
    ? (getConnector(connection.connectorId)?.name ?? connection.connectorId)
    : null;
  const supported = !!connection && BACKFILL_CONNECTORS.has(connection.connectorId);
  const canFetch = supported && saved?.coverage.status !== 'unavailable';
  const months = (saved?.effective?.replacementMonths ?? []).filter(isMonth);
  if (months.length === 0) return { ...NONE, provider, canFetch };
  if (!connection)
    return {
      ...NONE,
      blocked:
        "This account's connection isn't in the data on this phone yet. Pull down on Accounts to reload, then come back.",
    };
  if (!supported)
    return {
      ...NONE,
      provider,
      blocked: `${provider} can't fetch past months. For each month the bank replaces here, import the bank's statement for that month instead.`,
    };
  if (!canFetch) return { ...NONE, provider };
  const current = today.slice(0, 7);
  return {
    months: months.filter((m) => m < current).sort((a, b) => b.localeCompare(a)),
    waiting: months.filter((m) => m >= current).sort(),
    blocked: null,
    provider,
    canFetch,
  };
}

/** The address of the screen that fetches one month. */
export function fetchPath(accountId: string, month: YearMonth): string {
  return `/history/fetch?account=${encodeURIComponent(accountId)}&month=${month}`;
}

/** Rows that will not be added, in the order the screen explains them. */
export const HELD_ORDER: readonly Exclude<BankBackfillDisposition, 'new'>[] = [
  'possible_duplicate',
  'currency_mismatch',
  'bank_review',
  'existing',
];

/** Rows by what happens to them, each list by date (newest first), then name. */
export function groupRows(
  rows: readonly BankBackfillRow[],
): Record<BankBackfillDisposition, BankBackfillRow[]> {
  const out: Record<BankBackfillDisposition, BankBackfillRow[]> = {
    new: [],
    existing: [],
    possible_duplicate: [],
    bank_review: [],
    currency_mismatch: [],
  };
  for (const r of rows) out[r.disposition].push(r);
  for (const list of Object.values(out))
    list.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  return out;
}

export interface Totals {
  currency: CurrencyCode;
  count: number;
  /** Positive minor units. */
  inflow: MinorUnits;
  outflow: MinorUnits;
}

/** Money in and out per currency, as positive numbers, for comparing with a statement. */
export function totalsOf(rows: readonly BankBackfillRow[]): Totals[] {
  const by = new Map<CurrencyCode, Totals>();
  for (const r of rows) {
    const t = by.get(r.currency) ?? { currency: r.currency, count: 0, inflow: 0, outflow: 0 };
    t.count += 1;
    if (r.amount >= 0) t.inflow += r.amount;
    else t.outflow -= r.amount;
    by.set(r.currency, t);
  }
  return [...by.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One line on what the bank sent. */
export function summaryText(preview: Pick<BankBackfillResponse, 'rows'>, month: YearMonth): string {
  const n = preview.rows.length;
  if (n === 0)
    return `The bank sent no posted transactions for ${formatMonth(month)}. The month may have been empty, or the connection may not reach back that far; the app can't tell which. To be sure, import the bank's statement for that month.`;
  const added = preview.rows.filter((r) => r.disposition === 'new').length;
  return `The bank sent ${count(n, 'posted transaction', 'posted transactions')} for ${formatMonth(month)}: ${added} new, ${n - added} not added.`;
}

/** Why one group of rows is not added. */
export function heldText(
  disposition: Exclude<BankBackfillDisposition, 'new'>,
  n: number,
  accountCurrency: CurrencyCode,
): string {
  const they = n === 1 ? 'It' : 'They';
  switch (disposition) {
    case 'possible_duplicate':
      return `${count(n, 'looks', 'look')} like a transaction already in this account (the same amount within a few days: a Monefy entry, a statement row, a cash entry or a pending bank row). ${they} ${n === 1 ? 'is' : 'are'} not added. If one is a real second purchase, import the bank's statement for the month and answer its duplicate question there.`;
    case 'currency_mismatch':
      return `${count(n, 'is', 'are')} not in ${accountCurrency}, this account's currency, so ${n === 1 ? 'it is' : 'they are'} not added.`;
    case 'bank_review':
      return `${count(n, 'was', 'were')} already held for you in Bank reviews (waiting, kept or skipped), so ${n === 1 ? 'it is' : 'they are'} not added again here.`;
    case 'existing':
      return `${count(n, 'is', 'are')} already saved from this connection.`;
  }
}

/** After a confirmed save. */
export function addedText(added: number, month: YearMonth, accountName: string): string {
  if (added === 0)
    return `Nothing new was added to ${accountName} for ${formatMonth(month)}: everything the bank sent was already saved or held.`;
  return `Added ${count(added, 'transaction', 'transactions')} from the bank to ${accountName} for ${formatMonth(month)}. Your rules ran on them, as on any synced transaction.`;
}

export const COVERAGE_NOTE =
  "The app can't tell whether the bank sent the whole month. Compare the totals with the bank's statement; if something is missing, import the statement for that month.";

export const UNSURE_TEXT =
  "Your backend didn't answer, so the app doesn't know whether the transactions were added. Ask the bank again: anything that was added shows as already saved, and nothing is added twice.";

export const CHANGED_TEXT =
  "The bank's answer or your history changed since this preview (a sync, an import, a settings change or another device), so nothing was added. Ask the bank again for a fresh preview.";

/**
 * Refusals that say for certain nothing was saved, even though they are 5xx:
 * the Worker answered on purpose. Any other 5xx, a timeout or no answer may
 * have been saved.
 */
const DEFINITE_5XX = new Set(['maintenance', 'provider_error', 'not_configured']);

export function isLostAnswer(status: number, code: string): boolean {
  if (code === 'superseded') return false;
  if (status === 0 || status === -1) return true;
  return status >= 500 && !DEFINITE_5XX.has(code);
}

/** A refusal in plain words. `fallback` is the Worker's own message. */
export function backfillErrorText(
  status: number,
  code: string,
  fallback: string,
  month: YearMonth,
): string {
  const m = formatMonth(month);
  switch (code) {
    case 'backfill_changed':
    case 'history_policy_changed':
      return CHANGED_TEXT;
    case 'invalid_backfill_month':
      return `${m} isn't a saved month the bank replaces for this account, or it isn't over yet. Tick it in History sources, check and save, then ask again.`;
    case 'unsupported_backfill':
      return `This account's connection can't fetch past months. Import the bank's statement for ${m} instead.`;
    case 'backfill_unavailable':
      return 'The connection is still syncing or needs repair. Let the sync finish, or repair it on Accounts, then ask again.';
    case 'backfill_too_large':
      return `${m} has more transactions than one save can take. Import the bank's statement for ${m} instead.`;
    case 'maintenance':
      return 'Your backend is paused for a backup or an update, so nothing was asked or saved. Try again in a few minutes.';
    case 'provider_error':
    case 'rate_limited':
    case 'needs_repair':
    case 'not_configured':
      return `${fallback} Nothing was saved.`;
  }
  if (status === 404) return 'This account is no longer on your backend.';
  return fallback;
}
