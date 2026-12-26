import {
  convertAmount,
  countsUnder,
  monthOf,
  reportTreatment,
  UNCATEGORIZED,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type MinorUnits,
  type TreatmentContext,
  type YearMonth,
} from '@manaclaude/shared';
import { memoOn } from '../../data/memo';

/** What came in and went out in one month, by category. */
export interface MonthSums {
  income: MinorUnits;
  spending: MinorUnits;
  incomeBy: ReadonlyMap<Id, MinorUnits>;
  spendingBy: ReadonlyMap<Id, MinorUnits>;
}

/**
 * Every month that has anything in it, with the rules and rates of the
 * reports. One pass over the history, kept for as long as the data is.
 */
export function monthSums(
  data: FinanceDataset,
  ctx: TreatmentContext,
  currency: CurrencyCode,
): ReadonlyMap<YearMonth, MonthSums> {
  return memoOn(data, `monthSums|${currency}`, ctx, () => {
    const by = { income: new Map<YearMonth, Map<Id, number>>(), spending: new Map() } as Record<
      'income' | 'spending',
      Map<YearMonth, Map<Id, number>>
    >;
    const months = new Set<YearMonth>();
    for (const txn of data.transactions) {
      const { kind } = reportTreatment(txn, ctx);
      if (kind === 'excluded') continue;
      const at = countsUnder(txn, ctx);
      const converted = convertAmount(at.amount, txn.currency, currency, data.fxRates, {
        mode: 'on',
        date: at.date,
      });
      if (converted === null) continue;
      const month = monthOf(at.date);
      months.add(month);
      let sums = by[kind].get(month);
      if (!sums) by[kind].set(month, (sums = new Map()));
      const id = at.categoryId ?? UNCATEGORIZED;
      sums.set(id, (sums.get(id) ?? 0) + (kind === 'spending' ? -converted : converted));
    }
    // A category whose refunds outweigh its purchases counts as nothing under that rule.
    if (ctx.policies.categoryFloor === 'zero')
      for (const sums of by.spending.values())
        for (const [id, amount] of sums) sums.set(id, Math.max(0, amount));
    const total = (sums: ReadonlyMap<Id, number>) => [...sums.values()].reduce((s, v) => s + v, 0);
    const none: ReadonlyMap<Id, number> = new Map();
    return new Map(
      [...months].map((month) => {
        const incomeBy = by.income.get(month) ?? none;
        const spendingBy = by.spending.get(month) ?? none;
        return [
          month,
          { income: total(incomeBy), spending: total(spendingBy), incomeBy, spendingBy },
        ];
      }),
    );
  });
}

/** One number of every month, to compare or average. */
export function perMonth(
  sums: ReadonlyMap<YearMonth, MonthSums>,
  pick: (m: MonthSums) => MinorUnits,
): ReadonlyMap<YearMonth, MinorUnits> {
  return new Map([...sums].map(([month, m]) => [month, pick(m)]));
}
