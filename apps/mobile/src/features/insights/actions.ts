import { SETTINGS_LIMITS, type Id, type MinorUnits } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../data/settingsStore';

/** Puts an insight away. It stays away until there is something new to say. */
export function putAway(id: string): void {
  const away = getSettings().dismissedInsights ?? [];
  if (away.includes(id)) return;
  // The oldest go first: what they were about is long over.
  updateSettings({ dismissedInsights: [...away, id].slice(-SETTINGS_LIMITS.dismissedInsights) });
}

export function bringBack(id: string): void {
  const away = getSettings().dismissedInsights ?? [];
  updateSettings({ dismissedInsights: away.filter((x) => x !== id) });
}

/** Say so when an account holds less than this; null to stop. In the account's currency. */
export function setLowBalance(accountId: Id, amount: MinorUnits | null): void {
  const { [accountId]: _, ...rest } = getSettings().lowBalances ?? {};
  updateSettings({ lowBalances: amount === null ? rest : { ...rest, [accountId]: amount } });
}
