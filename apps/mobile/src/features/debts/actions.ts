import type { DebtPlan, DebtTerms, Id } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../data/settingsStore';

/** Keeps what you typed in about paying a card or loan. What is left empty comes from the bank again. */
export function setDebtTerms(accountId: Id, terms: DebtTerms): void {
  const { [accountId]: _, ...rest } = getSettings().debtTerms ?? {};
  const kept = Object.fromEntries(
    Object.entries(terms).filter(([, value]) => value !== undefined && value !== false),
  ) as DebtTerms;
  updateSettings({
    debtTerms: Object.keys(kept).length > 0 ? { ...rest, [accountId]: kept } : rest,
  });
}

export function setDebtPlan(debtPlan: DebtPlan): void {
  updateSettings({ debtPlan });
}
