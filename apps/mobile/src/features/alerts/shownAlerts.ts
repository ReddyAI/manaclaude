import { useMemo } from 'react';
import { daysBetween, type Alert, type Transaction } from '@manaclaude/shared';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { useAlerts, type AlertsState } from './alertsStore';

/**
 * Whether a "charged twice" alert is only about two equal parts of one
 * purchase. A backend from before shared costs compares those too. It stays
 * when a charge like it was made around that day: that one can be real.
 */
function isAboutParts(
  alert: Alert,
  transactions: readonly Transaction[],
  byId: ReadonlyMap<string, Transaction>,
): boolean {
  if (alert.type !== 'duplicate' || alert.transactionId === null) return false;
  const part = byId.get(alert.transactionId);
  if (!part || part.splitParentId === null) return false;
  const alike = transactions.filter(
    (t) =>
      t.id !== part.id &&
      !t.isSplitParent &&
      t.accountId === part.accountId &&
      t.amount === part.amount &&
      Math.abs(daysBetween(t.date, part.date)) <= 1,
  );
  return alike.length > 0 && alike.every((t) => t.splitParentId === part.splitParentId);
}

export function realAlerts(
  alerts: readonly Alert[],
  transactions: readonly Transaction[],
  byId: ReadonlyMap<string, Transaction>,
): Alert[] {
  return alerts.filter((a) => !isAboutParts(a, transactions, byId));
}

/** The alerts worth showing, with the state of loading them. */
export function useShownAlerts(): AlertsState {
  const state = useAlerts();
  const { transactions } = useFinance();
  const { transactionsById } = useLookups();
  const { alerts } = state;
  const shown = useMemo(
    () => (alerts ? realAlerts(alerts, transactions, transactionsById) : null),
    [alerts, transactions, transactionsById],
  );
  return { ...state, alerts: shown };
}
