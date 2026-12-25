import { useMemo } from 'react';
import { asMine, monthPlan, type YearMonth } from '@manaclaude/shared';
import { useBills } from '../../data/bills';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { useBillParts } from '../sharing/useBillParts';

/** The spending plan of a month in the report currency, and in the second one in Both mode. */
export function useMonthPlan(month: YearMonth) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const { planning, plannedCosts, plannedIncome } = useSettings();
  const { items, charges } = useBills();
  const parts = useBillParts();
  return useMemo(() => {
    // A shared bill costs you your part.
    const mine = asMine(items, parts);
    return display.dual((currency) =>
      monthPlan({
        month,
        today,
        currency,
        rates: data.fxRates,
        items: mine,
        charges,
        transactions: data.transactions,
        treatment: lookups.treatment,
        shared: lookups.shared,
        savings: planning
          ? { amount: planning.monthlyContribution, currency: planning.currency }
          : null,
        costs: plannedCosts,
        incomes: plannedIncome,
      }),
    );
  }, [
    month,
    today,
    display,
    data.fxRates,
    data.transactions,
    lookups.treatment,
    lookups.shared,
    items,
    parts,
    charges,
    planning,
    plannedCosts,
    plannedIncome,
  ]);
}
