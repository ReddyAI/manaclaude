import { decToNumber, type Security } from '@manaclaude/shared';

/** The name and colour of each kind of investment, the same on every page. */
export const ASSET_CLASS: Record<
  Security['assetClass'],
  { label: string; color: 'c1' | 'c2' | 'c3' | 'c5' | 'c6' | 'c9' | 'c12' }
> = {
  us_stocks: { label: 'US stocks', color: 'c1' },
  intl_stocks: { label: 'International', color: 'c3' },
  india_stocks: { label: 'India stocks', color: 'c6' },
  bonds: { label: 'Bonds', color: 'c5' },
  crypto: { label: 'Crypto', color: 'c2' },
  cash: { label: 'Cash', color: 'c9' },
  other: { label: 'Other', color: 'c12' },
};

/** "412.338" with at most four decimals. */
export const qty = (q: string): string =>
  decToNumber(q).toLocaleString(undefined, { maximumFractionDigits: 4 });

/** "+34.9%", or nothing when the cost is not known. */
export const pct = (v: number | null): string =>
  v === null ? '' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`;
