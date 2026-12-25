import {
  addDays,
  addMonthsToMonth,
  classifyAccountType,
  convertAmount,
  cumulativeDailySpending,
  daysInMonth,
  firstDayOfMonth,
  lastDayOfMonth,
  monthOf,
  reportTreatment,
  summarizeSpending,
  type CurrencyCode,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
  type SpendingSummary,
  type Transaction,
  type TreatmentContext,
  type YearMonth,
  type Account,
  type AccountType,
} from '@manaclaude/shared';
import { isBalanceUnknown } from './manualBalance';
import { memoOn } from './memo';

/**
 * Derived numbers several screens share (dashboard, net worth, budgets).
 * Pure functions of the dataset; screens call them inside useMemo.
 */

export interface NetWorthBreakdown {
  assets: MinorUnits;
  liabilities: MinorUnits;
  netWorth: MinorUnits;
  currency: CurrencyCode;
  /** Accounts net worth would count, but with no rate to `currency`: they add nothing. */
  noRate: Account[];
}

/**
 * True when an account adds to net worth: switched in, and with a balance
 * someone has said. An unknown balance is a placeholder 0 and is left out,
 * never added as 0. Every net worth number goes through this.
 */
export function countsInNetWorth(a: Account): boolean {
  return a.includeInNetWorth && !isBalanceUnknown(a);
}

/**
 * Accounts among `accounts` whose balance can't be converted to `currency`
 * with the latest rates. A total in that currency leaves them out, so a
 * screen showing the total names them.
 */
export function accountsWithoutRate(
  accounts: readonly Account[],
  currency: CurrencyCode,
  rates: FinanceDataset['fxRates'],
): Account[] {
  return accounts.filter((a) => convertAmount(a.balance, a.currency, currency, rates) === null);
}

/** Net worth now, converting every balance with the latest rate. */
export function currentNetWorth(data: FinanceDataset, currency: CurrencyCode): NetWorthBreakdown {
  let assets = 0;
  let liabilities = 0;
  for (const a of data.accounts) {
    if (!countsInNetWorth(a)) continue;
    const v = convertAmount(a.balance, a.currency, currency, data.fxRates) ?? 0;
    if (classifyAccountType(a.type) === 'liability') liabilities += v;
    else assets += v;
  }
  const noRate = accountsWithoutRate(
    data.accounts.filter(countsInNetWorth),
    currency,
    data.fxRates,
  );
  return { assets, liabilities, netWorth: assets - liabilities, currency, noRate };
}

export interface NetWorthByType {
  /** What each kind of account adds, converted like currentNetWorth (liabilities as owed). */
  byType: Map<AccountType, MinorUnits>;
  /** Shown accounts whose balance is unknown, which net worth leaves out. */
  unknown: Account[];
  /** Accounts net worth would count, but with no rate to the currency. */
  noRate: Account[];
}

/**
 * Net worth split by kind of account. It counts exactly what currentNetWorth
 * counts, so the kinds add up to its assets and liabilities.
 */
export function netWorthByType(data: FinanceDataset, currency: CurrencyCode): NetWorthByType {
  const byType = new Map<AccountType, MinorUnits>();
  for (const a of data.accounts) {
    if (!countsInNetWorth(a)) continue;
    const v = convertAmount(a.balance, a.currency, currency, data.fxRates) ?? 0;
    byType.set(a.type, (byType.get(a.type) ?? 0) + v);
  }
  const unknown = data.accounts.filter((a) => isBalanceUnknown(a) && !a.hidden);
  const noRate = accountsWithoutRate(
    data.accounts.filter(countsInNetWorth),
    currency,
    data.fxRates,
  );
  return { byType, unknown, noRate };
}

export interface SeriesPoint {
  date: LocalDate;
  value: MinorUnits;
}

/** Net worth per snapshot date (weekly), converted with the latest rate. */
export function netWorthHistory(data: FinanceDataset, currency: CurrencyCode): SeriesPoint[] {
  return memoOn(data, `netWorthHistory|${currency}`, null, () =>
    buildNetWorthHistory(data, currency),
  );
}

function buildNetWorthHistory(data: FinanceDataset, currency: CurrencyCode): SeriesPoint[] {
  const liabilityIds = new Set(
    data.accounts.filter((a) => classifyAccountType(a.type) === 'liability').map((a) => a.id),
  );
  const included = new Set(data.accounts.filter(countsInNetWorth).map((a) => a.id));
  const byDate = new Map<LocalDate, number>();
  for (const s of data.balanceHistory) {
    if (!included.has(s.accountId)) continue;
    const v = convertAmount(s.balance, s.currency, currency, data.fxRates) ?? 0;
    byDate.set(s.date, (byDate.get(s.date) ?? 0) + (liabilityIds.has(s.accountId) ? -v : v));
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value }));
}

/** One account's saved balances, oldest first, in its own currency (what is owed, for a debt). */
export function accountHistory(
  data: FinanceDataset,
  account: Pick<Account, 'id' | 'currency'>,
): SeriesPoint[] {
  return memoOn(data, `accountHistory|${account.id}`, account.currency, () =>
    data.balanceHistory
      .filter((s) => s.accountId === account.id && s.currency === account.currency)
      .map((s) => ({ date: s.date, value: s.balance }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  );
}

/**
 * Transactions a spending or income total in `currency` leaves out: they
 * count in reports (reportTreatment) but no exchange rate converts them, so
 * summarizeSpending skips them (its `missingRate`). Same rule, so a screen
 * can name them.
 */
export function transactionsWithoutRate(
  data: Pick<FinanceDataset, 'transactions' | 'fxRates'>,
  ctx: TreatmentContext,
  from: LocalDate,
  to: LocalDate,
  currency: CurrencyCode,
): Transaction[] {
  return data.transactions.filter(
    (t) =>
      t.date >= from &&
      t.date <= to &&
      reportTreatment(t, ctx).kind !== 'excluded' &&
      convertAmount(t.amount, t.currency, currency, data.fxRates, { mode: 'on', date: t.date }) ===
        null,
  );
}

export interface MonthSpending {
  month: YearMonth;
  summary: SpendingSummary;
  /** Cumulative spending per day of this month up to today. */
  cumulative: MinorUnits[];
  /** Same for last month, full length. */
  lastMonthCumulative: MinorUnits[];
  /** Last month's spending up to the same day of the month. */
  lastMonthToDate: MinorUnits;
  daysInMonth: number;
  dayOfMonth: number;
  /** This month's transactions the totals leave out for want of an exchange rate. */
  noRate: Transaction[];
}

export function monthSpending(
  data: FinanceDataset,
  ctx: TreatmentContext,
  currency: CurrencyCode,
  today: LocalDate,
): MonthSpending {
  return memoOn(data, `monthSpending|${currency}|${today}`, ctx, () =>
    buildMonthSpending(data, ctx, currency, today),
  );
}

function buildMonthSpending(
  data: FinanceDataset,
  ctx: TreatmentContext,
  currency: CurrencyCode,
  today: LocalDate,
): MonthSpending {
  const month = monthOf(today);
  const prev = addMonthsToMonth(month, -1);
  const days = daysInMonth(month);
  const prevDays = daysInMonth(prev);
  const dayOfMonth = Number(today.slice(8, 10));
  const base = { currency, rates: data.fxRates };
  const summary = summarizeSpending(data.transactions, ctx, {
    ...base,
    from: firstDayOfMonth(month),
    to: today,
  });
  const cumulative = cumulativeDailySpending(data.transactions, ctx, {
    ...base,
    from: firstDayOfMonth(month),
    to: today,
    days: dayOfMonth,
  });
  const lastMonthCumulative = cumulativeDailySpending(data.transactions, ctx, {
    ...base,
    from: firstDayOfMonth(prev),
    to: lastDayOfMonth(prev),
    days: prevDays,
  });
  const lastMonthToDate = lastMonthCumulative[Math.min(dayOfMonth, prevDays) - 1] ?? 0;
  return {
    month,
    summary,
    cumulative,
    lastMonthCumulative,
    lastMonthToDate,
    daysInMonth: days,
    dayOfMonth,
    noRate: transactionsWithoutRate(data, ctx, firstDayOfMonth(month), today, currency),
  };
}

/** Recurring charges due between today and `days` from now, soonest first. */
export function upcomingRecurring(data: FinanceDataset, today: LocalDate, days: number) {
  const until = addDays(today, days);
  return data.recurring
    .filter(
      (r) =>
        r.status === 'active' &&
        r.nextDueDate !== null &&
        r.nextDueDate >= today &&
        r.nextDueDate <= until,
    )
    .sort((a, b) => (a.nextDueDate ?? '').localeCompare(b.nextDueDate ?? ''));
}
