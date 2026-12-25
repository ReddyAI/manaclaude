import { formatShortDate, todayLocal } from '@manaclaude/shared';
import { timeAgo } from '../accounts/health';
import type { ExtensionLink } from './orderKey';

/** What the extension does, in one line. */
export const EXTENSION_ABOUT = 'Reads your Amazon and Target orders in Chrome on your computer';

/** Whether the extension can send, and when it last did. null when there is nothing to say. */
export function linkText(link: ExtensionLink | null): string | null {
  if (!link?.key) return null;
  const { createdAt, lastUsedAt } = link.key;
  return lastUsedAt
    ? `Connected, last used ${timeAgo(lastUsedAt)}`
    : `Code made ${formatShortDate(todayLocal(new Date(createdAt)), todayLocal())}, not used yet`;
}
