import {
  convertAmount,
  summarizeSpending,
  withMoneyBack,
  type CurrencyCode,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
  type Transaction,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';

export interface ViewSummary {
  /** Everything that left and arrived, transfers and all. Both without a sign. */
  out: MinorUnits;
  in: MinorUnits;
  /** `in` less `out`. */
  net: MinorUnits;
  count: number;
  average: MinorUnits;
  /** The one with the biggest amount, whichever way it went. */
  largest: Transaction | null;
  first: LocalDate | null;
  last: LocalDate | null;
  /** What of it counts in reports, by the money policies. */
  spending: MinorUnits;
  income: MinorUnits;
  /** Left out of every number here: no rate to `currency`. */
  missingRate: number;
}

/** What the transactions a filter found add up to, each at its own day's rate. */
export function summarizeView(
  counted: readonly Transaction[],
  data: Pick<FinanceDataset, 'fxRates'>,
  { treatment: ctx, moneyBack }: Pick<Lookups, 'treatment' | 'moneyBack'>,
  currency: CurrencyCode,
): ViewSummary {
  const s: ViewSummary = {
    out: 0,
    in: 0,
    net: 0,
    count: 0,
    average: 0,
    largest: null,
    first: null,
    last: null,
    spending: 0,
    income: 0,
    missingRate: 0,
  };
  let biggest = -1;
  for (const t of counted) {
    if (s.first === null || t.date < s.first) s.first = t.date;
    if (s.last === null || t.date > s.last) s.last = t.date;
    const amount = convertAmount(t.amount, t.currency, currency, data.fxRates, {
      mode: 'on',
      date: t.date,
    });
    if (amount === null) {
      s.missingRate += 1;
      continue;
    }
    s.count += 1;
    if (amount < 0) s.out -= amount;
    else s.in += amount;
    if (Math.abs(amount) > biggest) {
      biggest = Math.abs(amount);
      s.largest = t;
    }
  }
  s.net = s.in - s.out;
  s.average = s.count > 0 ? Math.round((s.in + s.out) / s.count) : 0;
  if (s.first !== null && s.last !== null) {
    // Whenever it came back, it belongs to the purchases found here.
    const report = summarizeSpending(withMoneyBack(counted, moneyBack.credits, ctx), ctx, {
      from: s.first,
      to: s.last,
      currency,
      rates: data.fxRates,
    });
    s.spending = report.spending;
    s.income = report.income;
  }
  return s;
}
