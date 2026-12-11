import type {
  CurrencyCode,
  FxBackfillProgressResponse,
  FxBackfillQuoteProgress,
  FxLatestResponse,
  FxRefreshResponse,
  FxRateSource,
} from '@manaclaude/shared';
import { dateWithYear } from './rateRanges';
import { api } from '../../data/backend/client';
import { createScopedStore } from '../../data/backend/scopedStore';

/** GET /v1/fx/latest: the newest stored rate for one pair. */
export function getLatestRate(base: string, quote: string): Promise<FxLatestResponse> {
  return api<FxLatestResponse>(
    'GET',
    `/v1/fx/latest?base=${encodeURIComponent(base)}&quote=${encodeURIComponent(quote)}`,
  );
}

/** POST /v1/fx/refresh: asks both rate sources now. Each can take a while. */
export function refreshRates(): Promise<FxRefreshResponse> {
  return api<FxRefreshResponse>('POST', '/v1/fx/refresh', {}, { timeoutMs: 60_000 });
}

/** The USD to INR rate the Worker has now, in memory only, dropped when the backend changes. */
export const usdInrStore = createScopedStore(() => getLatestRate('USD', 'INR'));

/** The currencies the progress read is asked about; set by the screen before load(). */
let progressQuotes: CurrencyCode[] = [];

/**
 * GET /v1/fx/backfill/progress for the currencies the app uses (USD left out:
 * it is the base). The Worker takes up to 32; more are cut, alphabetically.
 */
export function getBackfillProgress(
  quotes: readonly CurrencyCode[],
): Promise<FxBackfillProgressResponse> {
  const list = [...new Set(quotes.map((q) => q.toUpperCase()))]
    .filter((q) => q !== 'USD' && /^[A-Z]{3}$/.test(q))
    .sort()
    .slice(0, 32);
  const query = list.length ? `?quotes=${list.join(',')}` : '';
  return api<FxBackfillProgressResponse>('GET', `/v1/fx/backfill/progress${query}`);
}

/** The nightly backfill's progress, dropped when the backend changes. */
export const backfillProgressStore = createScopedStore(() => getBackfillProgress(progressQuotes));

/** Loads the progress for these currencies (a new list loads again). */
export function loadBackfillProgress(quotes: readonly CurrencyCode[]): Promise<void> {
  const next = [...new Set(quotes)].sort() as CurrencyCode[];
  const changed = next.join() !== progressQuotes.join();
  progressQuotes = next;
  if (changed && backfillProgressStore.get().value) backfillProgressStore.reset();
  return backfillProgressStore.load();
}

/** One line for one currency's nightly backfill, in plain words; null for USD. */
export function backfillText(
  q: FxBackfillQuoteProgress,
  target: FxBackfillProgressResponse['target'],
): string | null {
  const range = (r: { from: string; through: string }) =>
    r.from === r.through
      ? dateWithYear(r.from)
      : `${dateWithYear(r.from)} to ${dateWithYear(r.through)}`;
  switch (q.status) {
    case 'base':
      return null;
    case 'no_history':
      return `${q.quote}: no transaction is old enough to need past rates yet.`;
    case 'caught_up':
      return `${q.quote}: every day checked${target ? ` from ${range(target)}` : q.verified ? ` from ${range(q.verified)}` : ''}. Up to date.`;
    case 'partial':
      return `${q.quote}: checked ${q.verified ? range(q.verified) : 'part of the range'} so far${target ? `; the night jobs are still filling in ${range(target)}` : ''}.`;
    case 'unverified':
      return `${q.quote}: not checked yet${target ? `. The night jobs will fetch ${range(target)}` : ''}, if the European Central Bank publishes ${q.quote}.`;
    default:
      return null;
  }
}

export const SOURCE_LABEL: Record<FxRateSource, string> = {
  openexchangerates: 'Open Exchange Rates',
  frankfurter_ecb: 'European Central Bank (through Frankfurter)',
  transfer_implied: "one of your own transfers' rate",
  manual: 'entered by hand',
  sample: 'sample data',
};

/** "2026-11-13 14:00 UTC" */
export function utcText(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

const plural = (n: number) => `${n} ${n === 1 ? 'rate' : 'rates'}`;

/** What a refresh did, in plain words. The Worker does not say why a source gave nothing. */
export function refreshText(r: FxRefreshResponse): string {
  const why =
    'either its key is not set on the Worker or it could not be reached; the Worker does not say which';
  if (r.openExchangeRates > 0 && r.frankfurter > 0)
    return `Open Exchange Rates gave ${plural(r.openExchangeRates)} and the European Central Bank ${plural(r.frankfurter)}.`;
  if (r.openExchangeRates > 0)
    return `Open Exchange Rates gave ${plural(r.openExchangeRates)}. The European Central Bank gave none: it could not be reached.`;
  if (r.frankfurter > 0)
    return `The European Central Bank gave ${plural(r.frankfurter)}. Open Exchange Rates gave none: ${why}.`;
  return 'No rates came back from either source, so the rates you have are unchanged. Open Exchange Rates needs its key on the Worker; both need the internet. The Worker does not say which one failed.';
}
