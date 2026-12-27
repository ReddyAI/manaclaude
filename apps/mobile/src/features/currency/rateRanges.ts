import {
  findRate,
  formatShortDate,
  type Account,
  type CurrencyCode,
  type FxRate,
  type LocalDate,
  type Transaction,
} from '@manaclaude/shared';

/**
 * How far back the Worker's day rates go for each currency the app uses
 * (Status and updates). Read from the dataset's fxRates; no route.
 *
 * A report converts a transaction with the rate on its day, or the nearest
 * one the Worker has: before the oldest rate, that oldest rate is used
 * (packages/shared/src/fx/convert.ts, pick).
 */

export interface RateRange {
  currency: CurrencyCode;
  /** Oldest and newest day with a rate between this currency and another; null when none. */
  from: LocalDate | null;
  to: LocalDate | null;
  /** The oldest transaction in this currency, when a report needs it converted. */
  oldestTransaction: LocalDate | null;
  /** True when that transaction is older than the oldest rate. */
  olderThanRates: boolean;
  /** No rate converts it to the report currency (the case blocks L, M, O and R name). */
  noRate: boolean;
}

export function rateRanges(
  data: {
    accounts: readonly Account[];
    transactions: readonly Transaction[];
    fxRates: readonly FxRate[];
  },
  reportCurrencies: readonly CurrencyCode[],
): RateRange[] {
  const main = reportCurrencies[0];
  const used = new Set<CurrencyCode>();
  for (const a of data.accounts) if (!a.hidden) used.add(a.currency);
  for (const t of data.transactions) used.add(t.currency);

  const oldest = new Map<CurrencyCode, LocalDate>();
  for (const t of data.transactions) {
    const seen = oldest.get(t.currency);
    if (!seen || t.date < seen) oldest.set(t.currency, t.date);
  }

  return [...used].sort().map((currency) => {
    const own = data.fxRates.filter((r) => r.base === currency || r.quote === currency);
    const dates = own.map((r) => r.date).sort();
    const from = dates[0] ?? null;
    const to = dates[dates.length - 1] ?? null;
    const needsRate = reportCurrencies.some((r) => r !== currency);
    const first = needsRate ? (oldest.get(currency) ?? null) : null;
    return {
      currency,
      from,
      to,
      oldestTransaction: first,
      olderThanRates: first !== null && from !== null && first < from,
      noRate: main !== undefined && findRate(data.fxRates, currency, main) === null,
    };
  });
}

/** "Jun 17, 2026": always with the year, since ranges can cross one. */
export function dateWithYear(date: LocalDate): string {
  return formatShortDate(date, '0000-01-01');
}

/**
 * One line about past rates that are missing for money there really is, with
 * how far back the rates go; null when nothing is missing. Status says it.
 */
export function missingRatesText(ranges: readonly RateRange[]): string | null {
  const none = ranges.filter((r) => r.noRate).map((r) => r.currency);
  const late = ranges
    .filter((r) => !r.noRate && r.olderThanRates && r.from !== null)
    .map(
      (r) =>
        `${r.currency} rates go back to ${dateWithYear(r.from!)}, and your oldest ${r.currency} entry is from ${dateWithYear(r.oldestTransaction!)}`,
    );
  const parts = [
    late.length > 0 ? `${late.join('. ')}. Older entries use the oldest rate.` : null,
    none.length > 0
      ? `There is no rate for ${none.join(' and ')}, so totals leave that money out.`
      : null,
  ];
  return parts.filter(Boolean).join(' ') || null;
}
