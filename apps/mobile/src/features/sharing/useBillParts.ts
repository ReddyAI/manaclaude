import { useMemo } from 'react';
import { billParts, NO_SHARING, type Id, type MinorUnits } from '@manaclaude/shared';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';

/** Your part of each bill that is always shared, by the bill's id. The others are all yours. */
export function useBillParts(): ReadonlyMap<Id, MinorUnits> {
  const { recurring, transactions } = useFinance();
  const { shared } = useLookups();
  const today = useToday();
  const { sharing = NO_SHARING } = useSettings();
  return useMemo(
    () => billParts(recurring, sharing.rules, shared, transactions, today),
    [recurring, sharing.rules, shared, transactions, today],
  );
}
