import { useEffect, useMemo } from 'react';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { loadPasses, usePasses } from '../passes/passesStore';
import { useWorth } from '../passes/worth';
import { buildInsights, type Insight } from './insights';

export interface Insights {
  shown: Insight[];
  /** Still true, but put away. */
  away: Insight[];
}

/** What there is to say today, from the data in the app. */
export function useInsights(): Insights {
  const data = useFinance();
  const worth = useWorth();
  const lookups = useLookups();
  const today = useToday();
  const currency = useMoneyDisplay().reportCurrency;
  const { lowBalances, billingNotes, debtTerms, dismissedInsights } = useSettings();
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { mode, lastLoadedAt } = useBackendStatus();
  const { passes } = usePasses();

  // Gift cards are kept apart from the rest of the data. Without them, only their insights are missing.
  useEffect(() => {
    if (ready) void loadPasses();
  }, [ready, config.scope, lastLoadedAt]);

  const all = useMemo(
    () =>
      buildInsights({
        data,
        worth,
        lookups,
        lowBalances,
        billingNotes,
        debtTerms,
        today,
        currency,
        passes: mode === 'live' ? passes : null,
        pricesInAlerts: ready,
      }),
    [
      data,
      worth,
      lookups,
      lowBalances,
      billingNotes,
      debtTerms,
      today,
      currency,
      mode,
      passes,
      ready,
    ],
  );
  return useMemo(() => {
    const away = new Set(dismissedInsights);
    return { shown: all.filter((i) => !away.has(i.id)), away: all.filter((i) => away.has(i.id)) };
  }, [all, dismissedInsights]);
}
