import {
  DEFAULT_FX_QUOTES,
  findRate,
  parseFrankfurter,
  type CurrencyCode,
  type FxRate,
  type LocalDate,
} from '@manaclaude/shared';
import type { Env } from '../env';
import { bulkInsertSpecs, runSpecs } from '../db/bulk';
import { selectAll } from '../db/table';
import { fxRatesTable } from '../db/tables';

import { FRANKFURTER_URL } from './backfill';
import { latestQuotes, rateBody, RatesUnavailable, validDay, validRateTable } from './responses';
import { ApiError, badRequest } from '../util/errors';

export const OXR_LATEST_URL = 'https://openexchangerates.org/api/latest.json';
export { backfillMissingHistory, FRANKFURTER_URL } from './backfill';

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Currencies to store: the default plus that of every account and entry. The
 * entries' ones are looked up one by one in their index, never by reading it all.
 */
export async function quoteCurrencies(db: D1Database): Promise<CurrencyCode[]> {
  const res = await db
    .prepare(
      `WITH RECURSIVE entries(currency) AS (
         SELECT min(currency) FROM transactions
         UNION ALL
         SELECT (SELECT min(t.currency) FROM transactions t WHERE t.currency > entries.currency)
         FROM entries WHERE entries.currency IS NOT NULL
       )
       SELECT currency FROM entries WHERE currency IS NOT NULL
       UNION SELECT currency FROM accounts`,
    )
    .all<{ currency: string }>();
  return [...new Set([...DEFAULT_FX_QUOTES, ...res.results.map((r) => r.currency)])].filter(
    (c) => c !== 'USD',
  );
}

/** Upserts rates with multi-row statements: two years of daily rates is a handful of D1 queries. */
export async function storeRates(db: D1Database, rates: readonly FxRate[]): Promise<number> {
  await runSpecs(db, bulkInsertSpecs(fxRatesTable, rates, 'upsert'));
  return rates.length;
}

/** Hourly cron: Open Exchange Rates latest.json (USD base). Needs the OXR_APP_ID secret. */
export async function fetchOpenExchangeRates(env: Env, doFetch: FetchFn = fetch): Promise<number> {
  if (!env.OXR_APP_ID) return 0;
  const res = await doFetch(`${OXR_LATEST_URL}?app_id=${encodeURIComponent(env.OXR_APP_ID)}`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new RatesUnavailable(`Open Exchange Rates returned HTTP ${res.status}`);
  const rates = await latestQuotes(res, true, await quoteCurrencies(env.DB), new Date());
  return storeRates(env.DB, rates);
}

/** Daily cron: ECB rates through Frankfurter (no key). Fallback and history. */
export async function fetchFrankfurterLatest(env: Env, doFetch: FetchFn = fetch): Promise<number> {
  const quotes = await quoteCurrencies(env.DB);
  const res = await doFetch(`${FRANKFURTER_URL}/latest?base=USD&symbols=${quotes.join(',')}`);
  if (!res.ok) throw new RatesUnavailable(`Frankfurter returned HTTP ${res.status}`);
  return storeRates(env.DB, await latestQuotes(res, false, quotes, new Date()));
}

/** Backfills daily ECB history for a range (used for old imports and reports). */
export async function backfillFrankfurter(
  env: Env,
  from: LocalDate,
  to: LocalDate,
  doFetch: FetchFn = fetch,
  now = new Date(),
): Promise<number> {
  if (!validDay(from) || !validDay(to) || from > to || to > now.toISOString().slice(0, 10))
    throw badRequest('Choose a valid date range ending no later than today.', 'invalid_body');
  const quotes = await quoteCurrencies(env.DB);
  let rates: FxRate[];
  try {
    const res = await doFetch(
      `${FRANKFURTER_URL}/${from}..${to}?base=USD&symbols=${quotes.join(',')}`,
      {
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      },
    );
    const data = await rateBody(res, 1_000_000);
    if (
      !data ||
      typeof data !== 'object' ||
      !('base' in data) ||
      data.base !== 'USD' ||
      ('amount' in data && data.amount !== 1) ||
      !('rates' in data) ||
      !data.rates ||
      typeof data.rates !== 'object' ||
      Array.isArray(data.rates) ||
      !Object.entries(data.rates).every(
        ([date, table]) => validDay(date) && date >= from && date <= to && validRateTable(table),
      )
    )
      throw new Error('Invalid historical FX response');
    rates = parseFrankfurter(data, quotes);
  } catch {
    throw new ApiError(
      502,
      'fx_history_unavailable',
      'Could not verify historical rates. Try a shorter date range or retry later.',
    );
  }
  return storeRates(env.DB, rates);
}

export function loadRates(db: D1Database): Promise<FxRate[]> {
  return selectAll(db, fxRatesTable, '', [], 'date');
}

/**
 * Latest rate for a pair. Prefers the hourly OXR rate; falls back to ECB.
 * findRate already crosses through USD.
 */
export async function latestRate(db: D1Database, base: CurrencyCode, quote: CurrencyCode) {
  const rates = await loadRates(db);
  const oxr = rates.filter((r) => r.source === 'openexchangerates');
  return (
    findRate(oxr.length > 0 ? oxr : rates, base, quote, { mode: 'latest' }) ??
    findRate(rates, base, quote, { mode: 'latest' })
  );
}

/** Preserve the count fields for installed clients. Only count changed D1 rows. */
export async function refreshRates(env: Env, doFetch: FetchFn = fetch, now = new Date()) {
  const quotes = await quoteCurrencies(env.DB);
  async function read(oxr: boolean) {
    const failed = (
      status: 'not_configured' | 'unavailable' | 'invalid_response' | 'storage_error',
      httpStatus?: number,
    ) => ({ status, received: 0, changed: 0, ...(httpStatus ? { httpStatus } : {}) });
    if (oxr && !env.OXR_APP_ID) return failed('not_configured');
    const url = oxr
      ? OXR_LATEST_URL + '?app_id=' + encodeURIComponent(env.OXR_APP_ID!)
      : FRANKFURTER_URL + '/latest?base=USD';
    let response: Response;
    try {
      response = await doFetch(url, {
        signal: AbortSignal.timeout(20_000),
        redirect: 'error',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return failed('unavailable', response.status);
    } catch {
      return failed('unavailable');
    }
    let rates: FxRate[];
    try {
      rates = await latestQuotes(response, oxr, quotes, now);
      if (!rates.length) return failed('invalid_response');
    } catch {
      return failed('invalid_response');
    }
    try {
      const writes = bulkInsertSpecs(fxRatesTable, rates, 'upsert').map((spec) => ({
        ...spec,
        sql:
          spec.sql +
          ' WHERE excluded.as_of >= fx_rates.as_of AND (excluded.rate <> fx_rates.rate OR excluded.as_of <> fx_rates.as_of)',
      }));
      const saved = await runSpecs(env.DB, writes);
      return {
        status: 'ok' as const,
        received: rates.length,
        changed: saved.reduce((n, row) => n + row.meta.changes, 0),
      };
    } catch {
      return failed('storage_error');
    }
  }
  const [oxr, ecb] = await Promise.all([read(true), read(false)]);
  return {
    openExchangeRates: oxr.changed,
    frankfurter: ecb.changed,
    sources: { openExchangeRates: oxr, frankfurter: ecb },
  };
}
