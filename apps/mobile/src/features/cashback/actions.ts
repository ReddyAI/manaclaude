import type { CardRewards, Id } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../data/settingsStore';

/** Keeps what a card pays back; null takes its rates away. */
export function setCardRewards(accountId: Id, rewards: CardRewards | null): void {
  const { [accountId]: _, ...rest } = getSettings().cardRewards ?? {};
  updateSettings({ cardRewards: rewards ? { ...rest, [accountId]: rewards } : rest });
}
