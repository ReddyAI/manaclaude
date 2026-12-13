import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { wazirxAdapter } from '../src/adapters/wazirx';
import { fakeFetch, fixture, makeConnection, makeCtx, type FakeCall } from './helpers/fakeFetch';
import {
  expectRepairOnExpiredToken,
  expectRepeatSyncIsQuiet,
  expectSyncShape,
} from './helpers/contract';

const SECRETS = { WAZIRX_API_KEY: 'demo-key', WAZIRX_API_SECRET: 'demo-secret' };
const H = 'api.wazirx.com/sapi/v1';

function routes(over: Record<string, unknown> = {}) {
  return {
    [`GET ${H}/funds`]: { json: fixture('wazirx', 'funds.json') },
    [`GET ${H}/tickers/24hr`]: { json: fixture('wazirx', 'tickers.json') },
    [`GET ${H}/myTrades`]: (call: FakeCall) => ({
      json:
        call.url.searchParams.get('symbol') === 'btcinr'
          ? fixture('wazirx', 'mytrades_btcinr.json')
          : call.url.searchParams.get('symbol') === 'usdtinr'
            ? fixture('wazirx', 'mytrades_usdtinr.json')
            : [],
    }),
    ...over,
  };
}
const ctxFor = (r = routes()) => makeCtx(SECRETS, fakeFetch(r));

describe('wazirx adapter', () => {
  it('rejects duplicated fund rows instead of adding the cash twice', async () => {
    const fund = { asset: 'inr', free: '1', locked: '0' };
    const ctx = ctxFor(routes({ [`GET ${H}/funds`]: { json: [fund, fund] } }));
    await expect(wazirxAdapter.sync(ctx, makeConnection('wazirx'))).rejects.toThrow(/funds/);
  });

  it('marks the valuation as partial when a nonzero asset has no price', async () => {
    const ctx = ctxFor(
      routes({
        [`GET ${H}/funds`]: { json: [{ asset: 'other', free: '1', locked: '0' }] },
      }),
    );
    const result = await wazirxAdapter.sync(ctx, makeConnection('wazirx'));
    expect(result.holdingsSnapshots?.[0]?.status).toBe('partial');
  });

  it('uses a positive cross rate when the direct INR quote is zero', async () => {
    const ctx = ctxFor(
      routes({
        [`GET ${H}/tickers/24hr`]: {
          json: [
            { symbol: 'btcinr', lastPrice: '0' },
            { symbol: 'btcusdt', lastPrice: '100' },
            { symbol: 'usdtinr', lastPrice: '88' },
          ],
        },
      }),
    );
    const result = await wazirxAdapter.sync(ctx, makeConnection('wazirx'));
    expect(result.holdings[0]?.price).toBe('8800');
  });

  it('signs signed calls with HMAC-SHA256 over the query string', async () => {
    const fetch = fakeFetch(routes());
    await wazirxAdapter.sync(makeCtx(SECRETS, fetch), makeConnection('wazirx'));
    const call = fetch.calls[0];
    const url = call?.url as URL;
    const signature = url.searchParams.get('signature');
    const unsigned = url.search.slice(1).replace(/&signature=.*$/, '');
    expect(signature).toBe(createHmac('sha256', 'demo-secret').update(unsigned).digest('hex'));
    expect(call?.headers['X-Api-Key']).toBe('demo-key');
    expect(url.searchParams.get('timestamp')).toBe(
      String(new Date('2026-11-05T12:00:00.000Z').getTime()),
    );
  });

  it('builds an INR crypto account: free INR is cash, coins are holdings priced from tickers', async () => {
    const result = await wazirxAdapter.sync(ctxFor(), makeConnection('wazirx'));
    await expectSyncShape(result);
    expect(result.holdings.map((h) => [h.symbol, h.quantity, h.price])).toEqual([
      ['BTC', '0.012', '5700000'],
      ['USDT', '100', '88.5'],
    ]);
    // 0.012 BTC x 57,00,000 + 100 USDT x 88.50 + 15,230.50 INR cash.
    expect(result.accounts[0]).toMatchObject({
      type: 'crypto',
      currency: 'INR',
      balance: 6_840_000 + 885_000 + 1_523_050,
    });
  });

  it('signs trades: buys are cash out, sells cash in', async () => {
    const { activities } = await wazirxAdapter.sync(ctxFor(), makeConnection('wazirx'));
    const byId = new Map(activities.map((a) => [a.externalId, a]));
    expect(byId.get('wx_btcinr_9001')).toMatchObject({
      type: 'buy',
      amount: -4_800_000,
      quantity: '0.01',
      symbol: 'BTC',
    });
    expect(byId.get('wx_btcinr_9003')).toMatchObject({ type: 'sell', amount: 1_680_000 });
    expect(byId.get('wx_usdtinr_9100')).toMatchObject({
      type: 'buy',
      amount: -860_000,
      symbol: 'USDT',
    });
  });

  it('derives lots from the trade history', async () => {
    const { store } = await expectRepeatSyncIsQuiet(wazirxAdapter, () => ctxFor());
    const btc = store.securities.find((s) => s.symbol === 'BTC');
    const holding = store.holdings.find((h) => h.securityId === btc?.id);
    const lots = store.taxLots.filter((l) => l.holdingId === holding?.id);
    // Bought 0.01 and 0.005, sold 0.003 (FIFO): 0.007 + 0.005 = 0.012 held.
    expect(lots.map((l) => l.quantity)).toEqual(['0.007', '0.005']);
    expect(lots.map((l) => l.costBasis)).toEqual([3_360_000, 2_600_000]);
  });

  it('asks for repair on 401 and on an invalid key code', async () => {
    await expectRepairOnExpiredToken(wazirxAdapter, () =>
      ctxFor(routes({ [`GET ${H}/funds`]: { status: 401, json: {} } })),
    );
    await expectRepairOnExpiredToken(wazirxAdapter, () =>
      ctxFor(
        routes({ [`GET ${H}/funds`]: { status: 400, json: fixture('wazirx', 'error_key.json') } }),
      ),
    );
  });
});

const trade = {
  symbol: 'shibinr',
  time: 1740000000000,
  id: 1,
  qty: '5',
  price: '2',
  quoteQty: '10',
  isBuyer: true,
};
it('pages sold positions with overlapping timestamps, distinct market IDs and historical USDT valuation', async () => {
  const full = Array.from({ length: 1000 }, (_, id) => ({ ...trade, id, time: trade.time + id }));
  const fetch = fakeFetch(
    routes({
      [`GET ${H}/tickers/24hr`]: {
        json: [
          { symbol: 'shibinr', lastPrice: '1' },
          { symbol: 'shibusdt', lastPrice: '1' },
          { symbol: 'usdtinr', lastPrice: '99' },
        ],
      },
      [`GET ${H}/myTrades`]: (c: FakeCall) => {
        const s = c.url.searchParams;
        if (s.get('symbol') === 'shibinr')
          return { json: s.has('endTime') ? [full[0], { ...trade, id: 1000 }] : full };
        return { json: s.get('symbol') === 'shibusdt' ? [{ ...trade, symbol: 'shibusdt' }] : [] };
      },
      [`GET ${H}/klines`]: {
        json: [[Math.floor(trade.time / 86400000) * 86400, 0, 0, 0, '82.3', 0]],
      },
    }),
  );
  const r = await wazirxAdapter.sync(makeCtx(SECRETS, fetch), makeConnection('wazirx'));
  expect(r.activities).toHaveLength(1003);
  expect(r.activities.at(-1)).toMatchObject({
    symbol: 'USDT',
    quantity: '10',
    amount: 82300,
    type: 'sell',
  });
  expect(r.activities.at(-2)).toMatchObject({ amount: -82300, price: '164.6', symbol: 'SHIB' });
  expect(fetch.calls.some((c) => c.url.searchParams.get('endTime') === String(trade.time))).toBe(
    true,
  );
});
it('resumes a bounded market sweep and rejects a stuck page', async () => {
  const calls: string[] = [];
  const over = {
    [`GET ${H}/tickers/24hr`]: {
      json: Array.from({ length: 15 }, (_, i) => ({ symbol: 'x' + i + 'inr', lastPrice: '1' })),
    },
  };
  const ctx = ctxFor(
    routes({
      ...over,
      [`GET ${H}/myTrades`]: (c: FakeCall) => {
        calls.push(c.url.searchParams.get('symbol')!);
        return { json: [] };
      },
    }),
  );
  const conn = makeConnection('wazirx');
  const first = await wazirxAdapter.sync(ctx, conn);
  expect(calls.length).toBeLessThan(15);
  await wazirxAdapter.sync(ctx, { ...conn, syncCursor: first.nextCursor });
  expect(new Set(calls).size).toBe(15);
  await expect(
    wazirxAdapter.sync(
      ctxFor(
        routes({
          [`GET ${H}/myTrades`]: { json: Array(1000).fill({ ...trade, symbol: 'btcinr' }) },
        }),
      ),
      conn,
    ),
  ).rejects.toThrow();
});

it('does not substitute a live ticker when historical INR pricing is missing', async () => {
  const ctx = ctxFor(
    routes({
      [`GET ${H}/myTrades`]: (c: FakeCall) => ({
        json:
          c.url.searchParams.get('symbol') === 'btcusdt' ? [{ ...trade, symbol: 'btcusdt' }] : [],
      }),
      [`GET ${H}/klines`]: { json: [] },
    }),
  );
  await expect(wazirxAdapter.sync(ctx, makeConnection('wazirx'))).rejects.toThrow(
    /historical INR price/,
  );
});
