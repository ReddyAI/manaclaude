import { useMemo } from 'react';
import { useLookups, useToday } from '../../data/selectors';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { overview, type SharedOverview } from './overview';

/** Who owes what, added up in the report currency at today's rate. */
export function useSharedOverview(): SharedOverview & { currency: string } {
  const { shared } = useLookups();
  const today = useToday();
  const { convert, reportCurrency } = useMoneyDisplay();
  return useMemo(
    () => ({
      ...overview(shared, today, (amount, currency) => convert(amount, currency, reportCurrency)),
      currency: reportCurrency,
    }),
    [shared, today, convert, reportCurrency],
  );
}
