import { useMemo } from 'react';
import { billParts, NO_SHARING, type Id, type MinorUnits } from '@manaclaude/shared';
import { useBills } from '../../data/bills';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';

/** Your part of each bill that is always shared, by the bill's id. The others are all yours. */
export function useBillParts(): ReadonlyMap<Id, MinorUnits> {
  const { transactions } = useFinance();
  const { items } = useBills();
  const { shared } = useLookups();
  const today = useToday();
  const { sharing = NO_SHARING } = useSettings();
  return useMemo(
    () => billParts(items, sharing.rules, shared, transactions, today),
    [items, sharing.rules, shared, transactions, today],
  );
}
