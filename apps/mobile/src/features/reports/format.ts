import { formatMoney, type CurrencyCode, type MinorUnits } from '@manaclaude/shared';

/** "12.5%" with one decimal under 10%, whole numbers above. */
export function formatShare(share: number | null): string {
  if (share === null) return '';
  const pct = share * 100;
  const shown = Math.abs(pct) < 10 ? Math.round(pct * 10) / 10 : Math.round(pct);
  return `${shown}%`;
}

/** Less than this apart counts as the same. */
const SAME: MinorUnits = 100;

/** "$40 more", "$12 less", "the same" or "none before", against the period before. */
export function changeText(
  amount: MinorUnits,
  previous: MinorUnits,
  currency: CurrencyCode,
): string {
  if (previous <= 0) return 'none before';
  const change = amount - previous;
  if (Math.abs(change) < SAME) return 'the same';
  return `${formatMoney(Math.abs(change), currency, { cents: 'never' })} ${change > 0 ? 'more' : 'less'}`;
}
