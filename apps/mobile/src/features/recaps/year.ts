import {
  daysBetween,
  daysInMonth,
  formatMoney,
  formatMonth,
  formatShortDate,
  UNCATEGORIZED,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type MinorUnits,
  type Transaction,
  type YearMonth,
} from '@manaclaude/shared';
import { memoOn } from '../../data/memo';
import { billsOf } from '../../data/bills';
import { netWorthHistory } from '../../data/metrics';
import type { Lookups } from '../../data/selectors';
import { partsBy, type Part } from '../reports/breakdown';
import { countedTransactions, firstMonth, type Counted } from '../reports/counted';

export interface YearMonthLine {
  month: YearMonth;
  income: MinorUnits;
  spending: MinorUnits;
}

/** A year of money, or as much of it as there has been. */
export interface YearReview {
  year: string;
  from: LocalDate;
  /** Today in the year still running. */
  to: LocalDate;
  running: boolean;
  currency: CurrencyCode;
  spending: MinorUnits;
  income: MinorUnits;
  /** The same days of the year before; null when the history doesn't reach back that far. */
  previousSpending: MinorUnits | null;
  months: YearMonthLine[];
  categories: { categoryId: Id; amount: MinorUnits; previous: MinorUnits | null }[];
  shops: Part[];
  /** The biggest at each shop, bills left out: rent every month says nothing new. */
  biggest: { txn: Transaction; amount: MinorUnits }[];
  /** How many purchases, and on how many of the days. */
  purchases: number;
  spendingDays: number;
  /** Days the history covers, so a year it starts in counts from there. */
  days: number;
  /** The month the history starts in, which may hold only a few days. */
  partMonth: YearMonth | null;
  netWorthChange: MinorUnits | null;
}

/** The same day a year earlier; Feb 29 becomes Feb 28. */
function yearEarlier(date: LocalDate): LocalDate {
  const month = `${Number(date.slice(0, 4)) - 1}${date.slice(4, 7)}`;
  const day = Math.min(Number(date.slice(8, 10)), daysInMonth(month));
  return `${month}-${String(day).padStart(2, '0')}`;
}

const sum = (list: readonly Counted[], side: Counted['side']) =>
  list.reduce((s, c) => (c.side === side ? s + c.amount : s), 0);

function byCategory(list: readonly Counted[]): Map<Id, MinorUnits> {
  const out = new Map<Id, MinorUnits>();
  for (const { txn, side, amount } of list) {
    if (side !== 'spending') continue;
    const id = txn.categoryId ?? UNCATEGORIZED;
    out.set(id, (out.get(id) ?? 0) + amount);
  }
  return out;
}

/** The years there is anything to say about, newest first. This one always counts. */
export function reviewYears(
  data: Pick<FinanceDataset, 'transactions'>,
  today: LocalDate,
): string[] {
  const now = Number(today.slice(0, 4));
  const first = Number((firstMonth(data.transactions) ?? today).slice(0, 4));
  return Array.from({ length: Math.max(1, now - first + 1) }, (_, i) => String(now - i));
}

export function yearReview(
  data: FinanceDataset,
  lookups: Lookups,
  options: { year: string; currency: CurrencyCode; today: LocalDate },
): YearReview {
  const { year, currency, today } = options;
  return memoOn(data, `year|${year}|${currency}|${today}`, lookups, () =>
    buildYear(data, lookups, year, currency, today),
  );
}

function buildYear(
  data: FinanceDataset,
  lookups: Lookups,
  year: string,
  currency: CurrencyCode,
  today: LocalDate,
): YearReview {
  const from = `${year}-01-01`;
  const end = `${year}-12-31`;
  const to = end < today ? end : today;
  const now = countedTransactions(data, lookups.treatment, { from, to, currency });
  const oldest = firstMonth(data.transactions);
  const reaches = oldest !== null && oldest <= `${Number(year) - 1}-01`;
  const before = reaches
    ? countedTransactions(data, lookups.treatment, {
        from: yearEarlier(from),
        to: yearEarlier(to),
        currency,
      })
    : null;

  const months: YearMonthLine[] = Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, '0')}`,
    income: 0,
    spending: 0,
  }));
  const spendingDays = new Set<LocalDate>();
  let purchases = 0;
  for (const { txn, side, amount } of now) {
    months[Number(txn.date.slice(5, 7)) - 1]![side] += amount;
    if (side === 'spending' && amount > 0) {
      purchases += 1;
      spendingDays.add(txn.date);
    }
  }

  const bills = new Set(
    data.recurring.filter((r) => r.expectedAmount < 0).map((r) => r.name.toLowerCase()),
  );
  const { charges } = billsOf(data);
  const billed = new Set([...charges.values()].flat().map((t) => t.id));
  const biggest = new Map<string, { txn: Transaction; amount: MinorUnits }>();
  for (const { txn, side, amount } of now) {
    if (side !== 'spending' || amount <= 0) continue;
    if (txn.recurringId || billed.has(txn.id) || bills.has(txn.name.toLowerCase())) continue;
    const top = biggest.get(txn.name);
    if (!top || amount > top.amount) biggest.set(txn.name, { txn, amount });
  }
  const start = data.transactions.reduce((a, t) => (t.date < a ? t.date : a), to);

  const earlier = before && byCategory(before);
  const history = netWorthHistory(data, currency);
  const opening = history.findLast((p) => p.date < from) ?? history.find((p) => p.date <= to);
  const closing = history.findLast((p) => p.date <= to);

  return {
    year,
    from,
    to,
    running: to < end,
    currency,
    spending: sum(now, 'spending'),
    income: sum(now, 'income'),
    previousSpending: before && sum(before, 'spending'),
    months,
    categories: [...byCategory(now).entries()]
      .filter(([, amount]) => amount > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([categoryId, amount]) => ({
        categoryId,
        amount,
        previous: earlier && (earlier.get(categoryId) ?? 0),
      })),
    shops: partsBy('shop', 'spending', now, before, lookups, data.tags).filter((p) => p.amount > 0),
    biggest: [...biggest.values()].sort((a, b) => b.amount - a.amount).slice(0, 5),
    purchases,
    spendingDays: spendingDays.size,
    days: daysBetween(start > from ? start : from, to) + 1,
    partMonth: start.endsWith('-01') ? null : start.slice(0, 7),
    netWorthChange:
      opening && closing && opening !== closing ? closing.value - opening.value : null,
  };
}

/** The year in a few sentences, the ones there is something to say about. */
export function yearLines(r: YearReview, today: LocalDate): string[] {
  const money = (v: MinorUnits) => formatMoney(v, r.currency, { cents: 'never' });
  const name = (m: YearMonth) => formatMonth(m).split(' ')[0]!;
  const lines: string[] = [];
  // A month still running, or that the history starts in, would look like the cheapest.
  const full = r.months.filter(
    (m) => m.spending > 0 && m.month !== r.partMonth && (!r.running || m.month < r.to.slice(0, 7)),
  );
  if (full.length >= 3) {
    const sorted = [...full].sort((a, b) => b.spending - a.spending);
    const top = sorted[0]!;
    const low = sorted[sorted.length - 1]!;
    lines.push(
      `${name(top.month)} cost the most, at ${money(top.spending)}. ${name(low.month)} cost the least, at ${money(low.spending)}.`,
    );
  }
  if (r.income > 0) {
    const saved = r.income - r.spending;
    const share = Math.round((Math.abs(saved) / r.income) * 100);
    lines.push(
      saved >= 0
        ? `You kept ${money(saved)}, ${share}% of what came in.`
        : `${money(-saved)} more went out than came in.`,
    );
  }
  const often = [...r.shops].sort((a, b) => b.count - a.count)[0];
  if (often && often.count >= 5)
    lines.push(`You paid ${often.name} ${often.count} times, more than anyone else.`);
  const big = r.biggest[0];
  if (big)
    lines.push(
      `The biggest purchase was ${money(big.amount)} at ${big.txn.name} on ${formatShortDate(big.txn.date, today)}.`,
    );
  if (r.days >= 60 && r.spendingDays > 0 && r.days > r.spendingDays)
    lines.push(`Nothing was bought on ${r.days - r.spendingDays} of ${r.days} days.`);
  return lines;
}
