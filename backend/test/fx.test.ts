import { beforeEach, describe, expect, it } from 'vitest';
import { convertWithPolicy, findRate, type FxRate } from '@manaclaude/shared';
import oxrLatest from './fixtures/fx/oxr-latest.json';
import frankLatest from './fixtures/fx/frankfurter-latest.json';
import frankSeries from './fixtures/fx/frankfurter-timeseries.json';
import {
  backfillFrankfurter,
  fetchFrankfurterLatest,
  fetchOpenExchangeRates,
  latestRate,
  loadRates,
  quoteCurrencies,
} from '../src/fx/service';
import {
  createScheduledController,
  createExecutionContext,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { createWorker } from '../src/worker';
import { addAccount, addTxn, db, freshDb, testEnv } from './helpers';
import { client } from './worker';
import { nextQuote } from '../src/fx/backfill';
import { fetchScheduledLatest } from '../src/fx/latest';

/** A fetch that serves the saved provider responses and records the URLs. */
function fakeFetch() {
  const urls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith('https://openexchangerates.org/api/latest.json'))
      return Response.json(oxrLatest);
    if (url.startsWith('https://api.frankfurter.dev/v1/latest')) return Response.json(frankLatest);
    if (/api\.frankfurter\.dev\/v1\/\d{4}-\d{2}-\d{2}\.\./.test(url))
      return Response.json(frankSeries);
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { f, urls };
}

beforeEach(freshDb);

it('rejects future and oversized latest quotes without changing saved rates', async () => {
  const env = { ...testEnv, OXR_APP_ID: 'invented' };
  const now = () => new Date('2026-11-05T16:00:00Z');
  for (const bad of [
    { date: '2026-11-06', timestamp: Math.floor(now().getTime() / 1000) + 1 },
    { date: '2026-11-05', timestamp: 1793887200, padding: 'x'.repeat(40000) },
    { date: '2026-11-05', timestamp: 1793887200, amount: 5 },
  ]) {
    const f = (async () =>
      Response.json({ base: 'USD', rates: { INR: 80 }, ...bad })) as typeof fetch;
    const res = await client({ fetch: f, now }, env).api('POST', '/v1/fx/refresh');
    expect(res).toMatchObject({
      status: 503,
      body: {
        sources: {
          openExchangeRates: { status: 'invalid_response' },
          frankfurter: { status: 'invalid_response' },
        },
      },
    });
    for (const source of ['openexchangerates', 'frankfurter_ecb'] as const)
      await expect(fetchScheduledLatest(env, source, f, now())).rejects.toThrow();
    expect(await loadRates(env.DB)).toEqual([]);
  }
});

it('does not fetch invalid history ranges or save out-of-range quotes', async () => {
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return Response.json({
      ...frankSeries,
      rates: { ...frankSeries.rates, '2026-12-12': { INR: 300 } },
    });
  }) as typeof fetch;
  const { api } = client({ fetch: fetcher, now: () => new Date('2026-11-05T16:00:00Z') });
  const request = (from: string, to: string) => api('POST', '/v1/fx/backfill', { from, to });
  expect((await request('2026-02-30', '2026-03-03')).status).toBe(400);
  expect((await request('2026-10-20', '2026-10-10')).status).toBe(400);
  expect((await request('2026-01-01', '2026-11-06')).status).toBe(400);
  expect(calls).toBe(0);
  expect((await request('2026-10-13', '2026-10-17')).status).toBe(502);
  expect(await loadRates(testEnv.DB)).toEqual([]);
});

describe('FX rates', () => {
  it('stores the hourly Open Exchange Rates fetch with its timestamp, only for the currencies we use', async () => {
    const { f, urls } = fakeFetch();
    await addAccount({ type: 'savings', currency: 'INR', subtype: 'nre' });
    const env = { ...testEnv, OXR_APP_ID: 'sample-app-id' };
    const stored = await fetchOpenExchangeRates(env, f);
    expect(urls[0]).toBe('https://openexchangerates.org/api/latest.json?app_id=sample-app-id');
    const rates = await loadRates(testEnv.DB);
    expect(stored).toBe(rates.length);
    expect(rates.find((r) => r.quote === 'ZAR')).toBeUndefined();
    expect(rates.find((r) => r.quote === 'INR')).toEqual({
      base: 'USD',
      quote: 'INR',
      rate: 88.42,
      asOf: '2026-11-05T14:00:00.000Z',
      date: '2026-11-05',
      source: 'openexchangerates',
    });
    // A second fetch the same day replaces the day's row instead of adding one.
    await fetchOpenExchangeRates(env, f);
    expect((await loadRates(testEnv.DB)).filter((r) => r.quote === 'INR')).toHaveLength(1);
  });

  it('does nothing without the OXR_APP_ID secret', async () => {
    const { f, urls } = fakeFetch();
    expect(await fetchOpenExchangeRates({ ...testEnv, OXR_APP_ID: undefined }, f)).toBe(0);
    expect(urls).toEqual([]);
  });

  it('stores daily ECB rates from Frankfurter and backfills history', async () => {
    await addAccount({ type: 'savings', currency: 'EUR' });
    const { f, urls } = fakeFetch();
    await fetchFrankfurterLatest(testEnv, f);
    expect(urls[0]).toMatch(/^https:\/\/api\.frankfurter\.dev\/v1\/latest\?base=USD&symbols=/);
    const n = await backfillFrankfurter(testEnv, '2026-10-13', '2026-10-17', f);
    expect(n).toBe(10);
    const rates = await loadRates(testEnv.DB);
    const oct15 = rates.find((r) => r.date === '2026-10-15' && r.quote === 'INR');
    expect(oct15).toMatchObject({
      rate: 88.0,
      source: 'frankfurter_ecb',
      asOf: '2026-10-15T15:00:00.000Z',
    });
  });

  it('latest rate prefers the hourly OXR rate and falls back to ECB', async () => {
    const { f } = fakeFetch();
    await fetchFrankfurterLatest(testEnv, f);
    expect((await latestRate(testEnv.DB, 'USD', 'INR'))?.source).toBe('frankfurter_ecb');
    await fetchOpenExchangeRates({ ...testEnv, OXR_APP_ID: 'x' }, f);
    const r = await latestRate(testEnv.DB, 'USD', 'INR');
    expect(r).toMatchObject({ rate: 88.42, source: 'openexchangerates' });
    const res = await client().api<{ rate: number; asOf: string }>(
      'GET',
      '/v1/fx/latest?base=INR&quote=USD',
    );
    expect(res.body.rate).toBeCloseTo(1 / 88.42, 10);
    expect(res.body.asOf).toBe('2026-11-05T14:00:00.000Z');
  });

  it('conversion policy: balances use the latest rate, reports the day rate, linked transfers their own rate', async () => {
    await addAccount({ type: 'savings', currency: 'EUR' });
    const { f } = fakeFetch();
    await backfillFrankfurter(testEnv, '2026-10-13', '2026-10-17', f);
    await fetchOpenExchangeRates({ ...testEnv, OXR_APP_ID: 'x' }, f);
    const rates: FxRate[] = await loadRates(testEnv.DB);
    expect(convertWithPolicy(100_000, 'USD', 'INR', rates, { mode: 'latest' })).toBe(8_842_000);
    expect(
      convertWithPolicy(100_000, 'USD', 'INR', rates, { mode: 'on', date: '2026-10-15' }),
    ).toBe(8_800_000);
    const link = {
      id: 'l',
      outTransactionId: 'a',
      inTransactionId: 'b',
      outAmount: 200_000,
      outCurrency: 'USD',
      inAmount: 17_624_000,
      inCurrency: 'INR',
      impliedRate: 88.12,
      status: 'auto' as const,
      kind: 'transfer' as const,
      matchScore: 1,
      matchedBy: 'matcher' as const,
      createdAt: '',
      updatedAt: '',
    };
    expect(
      convertWithPolicy(200_000, 'USD', 'INR', rates, { mode: 'on', date: '2026-10-15' }, link),
    ).toBe(17_624_000);
    expect(findRate(rates, 'EUR', 'INR', { mode: 'on', date: '2026-10-15' })?.rate).toBeCloseTo(
      88.0 / 0.917,
      8,
    );
  });

  it('the hourly cron fetches OXR and the daily cron fetches ECB rates', async () => {
    const { f, urls } = fakeFetch();
    const worker = createWorker({ fetch: f });
    const env = { ...testEnv, OXR_APP_ID: 'x' };
    let ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({
        cron: '0 * * * *',
        scheduledTime: Date.parse('2026-11-05T14:00:00Z'),
      }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(urls.some((u) => u.includes('openexchangerates'))).toBe(true);
    ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({
        cron: '30 6 * * *',
        scheduledTime: Date.parse('2026-11-05T06:30:00Z'),
      }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(urls.some((u) => u.includes('frankfurter.dev/v1/latest'))).toBe(true);
  });
});

it('keeps rates for rupees, and for every currency an account or an entry is in', async () => {
  expect(await quoteCurrencies(testEnv.DB)).toEqual(['INR']);
  const checking = await addAccount({ type: 'checking' });
  expect(await quoteCurrencies(testEnv.DB)).toEqual(['INR']);
  await addAccount({ type: 'cash', currency: 'CHF' });
  await addTxn(checking, { amount: -500, date: '2026-10-01', currency: 'EUR' });
  await addTxn(checking, { amount: -700, date: '2026-10-02', currency: 'THB' });
  expect((await quoteCurrencies(testEnv.DB)).sort()).toEqual(['CHF', 'EUR', 'INR', 'THB']);
  // The one the nightly history takes next follows the same accounts and entries.
  expect(await nextQuote(testEnv.DB, 'EUR')).toBe('INR');
  expect(await nextQuote(testEnv.DB, 'INR')).toBe('THB');
});

it('keeps rates for whatever else has an amount: what you hold, gift cards, goals, bills', async () => {
  const broker = await addAccount({ type: 'brokerage' });
  await db.batch([
    db.prepare(
      `INSERT INTO securities (id, symbol, name, type, currency, asset_class)
       VALUES ('sec_1', 'KITE', 'Invented kites', 'stock', 'JPY', 'stock')`,
    ),
    db
      .prepare(
        `INSERT INTO holdings (id, account_id, security_id, quantity, price, price_as_of, market_value, currency, source)
         VALUES ('hol_1', ?, 'sec_1', '1', '10', '2026-12-28T00:00:00Z', 1000, 'JPY', 'manual')`,
      )
      .bind(broker.id),
    ...['GBP', null].map((currency, i) =>
      db
        .prepare(
          `INSERT INTO passes (id, kind, name, currency, starting_balance, created_at, updated_at)
           VALUES (?1, iif(?2 IS NULL, 'membership', 'gift_card'), 'Invented', ?2, iif(?2 IS NULL, NULL, 500), '', '')`,
        )
        .bind(`pass_${i}`, currency),
    ),
    db.prepare(
      `INSERT INTO goals (id, name, kind, target_amount, currency, color)
       VALUES ('goal_1', 'Invented trip', 'save_up', 100, 'CHF', 'c1')`,
    ),
    db.prepare(
      `INSERT INTO recurring_items (id, name, kind, frequency, expected_amount, currency, status, detected_by)
       VALUES ('rec_1', 'Invented club', 'bill', 'monthly', 100, 'SEK', 'active', 'user')`,
    ),
  ]);
  const all = ['CHF', 'GBP', 'INR', 'JPY', 'SEK'];
  expect((await quoteCurrencies(testEnv.DB)).sort()).toEqual(all);
  // The hourly rates and the nightly history take one after the other.
  const turns: (string | null)[] = [];
  for (let after = ''; turns.length < 7; after = turns.at(-1) ?? '')
    turns.push(await nextQuote(testEnv.DB, after));
  expect(turns).toEqual([...all, 'USD', null]);
});

it('distinguishes missing keys, unchanged rates and partial failure without exposing provider errors', async () => {
  const request = '/v1/fx/refresh';
  for (const currency of ['EUR', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SGD'])
    await addAccount({ type: 'savings', currency });
  const caller = client({ fetch: fakeFetch().f }, { ...testEnv, OXR_APP_ID: undefined });
  const first = await caller.api('POST', request);
  expect(first).toMatchObject({
    status: 200,
    body: {
      sources: {
        openExchangeRates: { status: 'not_configured' },
        frankfurter: { status: 'ok', changed: 4 },
      },
    },
  });
  expect(await caller.api('POST', request)).toMatchObject({
    status: 200,
    body: { frankfurter: 0, sources: { frankfurter: { status: 'ok', received: 4, changed: 0 } } },
  });
  const partial = client(
    {
      fetch: (async (url) =>
        String(url).includes('openexchangerates')
          ? new Response('private', { status: 429 })
          : Response.json(frankLatest)) as typeof fetch,
    },
    { ...testEnv, OXR_APP_ID: 'invented' },
  );
  expect(await partial.api('POST', request)).toMatchObject({
    status: 200,
    body: {
      sources: {
        openExchangeRates: { status: 'unavailable', httpStatus: 429 },
        frankfurter: { status: 'ok' },
      },
    },
  });
  const both = await client(
    {
      fetch: (async () =>
        Response.json({ base: 'USD', rates: {}, date: '2026-02-30' })) as typeof fetch,
    },
    { ...testEnv, OXR_APP_ID: 'invented' },
  ).api('POST', request);
  expect(both).toMatchObject({
    status: 503,
    body: {
      error: 'fx_refresh_failed',
      sources: {
        frankfurter: { status: 'invalid_response' },
        openExchangeRates: { status: 'invalid_response' },
      },
    },
  });
  expect(JSON.stringify(both)).not.toContain('invented');
  expect((await loadRates(testEnv.DB)).length).toBeGreaterThan(0);
});
