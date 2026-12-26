import {
  countsUnder,
  summarizeSpending,
  type CurrencyCode,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
  type Transaction,
  type TreatmentContext,
} from '@manaclaude/shared';
import { memoOn } from '../../data/memo';

/**
 * What a day came to: income less spending, by the same rules as every report
 * (transfers and card payments add nothing, and a purchase is at what it cost
 * after what came back for it). Worked out one day at a time as its header
 * scrolls into view, and kept until the data changes.
 */
export function dayTotal(
  data: FinanceDataset,
  ctx: TreatmentContext,
  date: LocalDate,
  currency: CurrencyCode,
): MinorUnits {
  const byDay = memoOn(data, 'transactionsByDay', ctx, () => {
    const days = new Map<LocalDate, Transaction[]>();
    for (const t of data.transactions) {
      const { date: day } = countsUnder(t, ctx);
      const list = days.get(day);
      if (list) list.push(t);
      else days.set(day, [t]);
    }
    return days;
  });
  return memoOn(data, `dayTotal|${date}|${currency}`, ctx, () =>
    totalOf(byDay.get(date) ?? [], data, ctx, currency),
  );
}

/** Income less spending of a list of transactions, each at its own day's rate. */
export function totalOf(
  transactions: readonly Transaction[],
  data: Pick<FinanceDataset, 'fxRates'>,
  ctx: TreatmentContext,
  currency: CurrencyCode,
): MinorUnits {
  let from = '9999-12-31';
  let to = '0000-01-01';
  for (const t of transactions) {
    const { date } = countsUnder(t, ctx);
    if (date < from) from = date;
    if (date > to) to = date;
  }
  if (transactions.length === 0) return 0;
  const s = summarizeSpending(transactions, ctx, { from, to, currency, rates: data.fxRates });
  return s.income - s.spending;
}
