import { useMemo } from 'react';
import {
  computeBudgetMonth,
  convertAmount,
  firstDayOfMonth,
  flexMoney,
  lastDayOfMonth,
  likelyFlexType,
  summarizeSpending,
  withoutBills,
  type BudgetMonthResult,
  type CurrencyCode,
  type FinanceDataset,
  type FlexMoney,
  type LocalDate,
  type Transaction,
  type TreatmentContext,
  type YearMonth,
} from '@manaclaude/shared';
import { billsOf } from '../../data/bills';
import { memoOn } from '../../data/memo';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';

/** Spending per category for a month in one currency, rate on each transaction's day. */
export function spentByCategory(
  data: FinanceDataset,
  ctx: TreatmentContext,
  month: YearMonth,
  currency: CurrencyCode,
  today: LocalDate,
  transactions: readonly Transaction[] = data.transactions,
) {
  const end = lastDayOfMonth(month) < today ? lastDayOfMonth(month) : today;
  return summarizeSpending(transactions, ctx, {
    from: firstDayOfMonth(month),
    to: end,
    currency,
    rates: data.fxRates,
  }).byCategory;
}

export function budgetForMonth(
  data: FinanceDataset,
  ctx: TreatmentContext,
  month: YearMonth,
  currency: CurrencyCode,
  today: LocalDate,
): BudgetMonthResult {
  return memoOn(data, `budget|${month}|${currency}|${today}`, ctx, () =>
    computeBudgetMonth({
      month,
      budgets: data.budgets.map((b) =>
        b.flexType ? b : { ...b, flexType: likelyFlexType(b, data.recurring) },
      ),
      currency,
      spentByCategory: (m) => spentByCategory(data, ctx, m, currency, today),
      budgetAmount: (b) => convertAmount(b.amount, b.currency, currency, data.fxRates) ?? 0,
    }),
  );
}

/** Flex mode's one number for a month. */
export function flexForMonth(
  data: FinanceDataset,
  ctx: TreatmentContext,
  month: YearMonth,
  currency: CurrencyCode,
  today: LocalDate,
): FlexMoney {
  return memoOn(data, `flex|${month}|${currency}|${today}`, ctx, () => {
    const { items, charges } = billsOf(data);
    return flexMoney(
      budgetForMonth(data, ctx, month, currency, today),
      spentByCategory(
        data,
        ctx,
        month,
        currency,
        today,
        withoutBills(data.transactions, items, charges),
      ),
    );
  });
}

/** Budget numbers for a month in the report currency. */
export function useBudgetData(month: YearMonth, flexMode: boolean) {
  const data = useFinance();
  const { treatment } = useLookups();
  const today = useToday();
  const { reportCurrency } = useMoneyDisplay();
  return useMemo(
    () => ({
      budget: budgetForMonth(data, treatment, month, reportCurrency, today),
      flex: flexMode ? flexForMonth(data, treatment, month, reportCurrency, today) : null,
    }),
    [data, treatment, month, today, reportCurrency, flexMode],
  );
}
