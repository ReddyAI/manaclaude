import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  type Holding,
  type PricePoint,
  type Security,
} from '@manaclaude/shared';
import { runNightlyStep, type NightlyState } from '../src/nightly';
import { meterDb } from '../src/db/meter';
import { insertStatement, selectAll } from '../src/db/table';
import { activitiesTable, holdingsTable, pricesTable, securitiesTable } from '../src/db/tables';
import { updateSettings } from '../src/services/settings';
import { db, freshDb, testEnv } from './helpers';

/** Thursday, Nov 5, 2026, just after the nightly run begins. */
const NOW = new Date('2026-11-05T06:37:00Z');
const TODAY = '2026-11-05';

const security = (over: Partial<Security> = {}): Security => ({
  id: 'sec_a',
  symbol: 'ACME',
  name: 'Acme Corp',
  type: 'equity',
  exchange: 'NASDAQ',
  currency: 'USD',
  isin: null,
  assetClass: 'us_stocks',
  isBenchmark: false,
  ...over,
});
async function hold(over: Partial<Security> = {}, price = '100') {
  const s = security(over);
  await insertStatement(db, securitiesTable, s).run();
  const h: Holding = {
    id: `hold_${s.id}`,
    accountId: 'acc_broker',
    securityId: s.id,
    quantity: '10',
    price,
    priceAsOf: NOW.toISOString(),
    marketValue: 100_000,
    costBasis: null,
    currency: s.currency,
    source: 'connector',
  };
  await insertStatement(db, holdingsTable, h).run();
  return s;
}
const onFile = async (id: string) =>
  (await selectAll(db, pricesTable, 'security_id = ?', [id], 'date')).map((p) => [p.date, p.close]);
const put = (...rows: [string, string, string][]) =>
  db.batch(
    rows.map(([securityId, date, close]) =>
      insertStatement(db, pricesTable, { securityId, date, close, currency: 'USD' } as PricePoint),
    ),
  );

/** Weekday closes in a window, as Yahoo Finance sends them. */
function chart(url: URL, close: (date: string) => number, currency = 'USD') {
  const from = new Date(Number(url.searchParams.get('period1')) * 1000).toISOString().slice(0, 10);
  const to = new Date(Number(url.searchParams.get('period2')) * 1000).toISOString().slice(0, 10);
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days.push(d);
  }
  return Response.json({
    chart: {
      result: [
        {
          meta: { currency, symbol: 'X' },
          timestamp: days.map((d) => Date.parse(`${d}T14:30:00Z`) / 1000),
          indicators: { quote: [{ close: days.map(close) }] },
        },
      ],
      error: null,
    },
  });
}
type Answer = (url: URL) => Response;
function market(answers: Record<string, Answer>) {
  const asked: string[] = [];
  const doFetch = (async (input: string) => {
    const url = new URL(input);
    asked.push(`${url.host} ${url.pathname.split('/').at(-1)}`);
    const answer = answers[url.host];
    if (!answer) throw new Error('Unexpected network');
    return answer(url);
  }) as unknown as typeof fetch;
  return { asked, doFetch };
}
const YAHOO = 'query1.finance.yahoo.com';

/** Runs the price part of one night to its end. */
async function night(doFetch: typeof fetch, now = NOW, env = testEnv) {
  const state: NightlyState = {
    day: addDays(now.toISOString().slice(0, 10), 0),
    phase: 'prices',
    after: '',
    alert: null,
    categorize: null,
    recap: null,
  };
  await db
    .prepare('INSERT OR REPLACE INTO nightly_state VALUES (1, ?, NULL, 0)')
    .bind(JSON.stringify(state))
    .run();
  for (let steps = 1; steps < 40; steps++) {
    const meter = meterDb(db);
    await runNightlyStep({ ...env, DB: meter.db }, now, { fetch: doFetch, now: () => now });
    expect(meter.used()).toBeLessThanOrEqual(38);
    const at = JSON.parse(
      (await db.prepare('SELECT state FROM nightly_state').first<string>('state'))!,
    ) as NightlyState;
    if (at.phase !== 'prices') return steps;
  }
  throw new Error('The price step never ended');
}

beforeEach(async () => {
  await freshDb();
  await updateSettings(db, { aiEnabled: false });
});

describe('closing prices read every night', () => {
  it('asks nobody when nothing is held', async () => {
    const m = market({});
    await night(m.doFetch);
    expect(m.asked).toEqual([]);
    expect(await selectAll(db, securitiesTable)).toEqual([]);
  });

  it('reads two years once, then keeps two weeks of days and the last close of each month', async () => {
    await hold();
    const m = market({ [YAHOO]: (url) => chart(url, () => 100) });
    await night(m.doFetch);
    // The S&P 500 came along to compare with.
    expect(await selectAll(db, securitiesTable, 'is_benchmark = 1')).toMatchObject([
      { symbol: 'SPY', currency: 'USD' },
    ]);
    expect([...m.asked].sort()).toEqual([`${YAHOO} ACME`, `${YAHOO} SPY`]);

    const dates = (await onFile('sec_a')).map(([d]) => d!);
    const recent = dates.filter((d) => d >= addDays(TODAY, -14));
    expect(recent).toHaveLength(11);
    const older = dates.filter((d) => d < addDays(TODAY, -14));
    // Nov 2024 to Sep 2026; October's last close is among the recent days.
    expect(older).toHaveLength(23);
    expect(older[0]).toBe('2024-11-29');
    expect(older.at(-1)).toBe('2026-09-30');
    expect(await onFile('sec_sp500')).toHaveLength(dates.length);

    // The next night only the last weeks are asked for.
    const again = market({
      [YAHOO]: (url) => {
        expect(Number(url.searchParams.get('period1')) * 1000).toBe(
          Date.parse(`${addDays(TODAY, 1 - 21)}T00:00:00Z`),
        );
        return chart(url, () => 101);
      },
    });
    await night(again.doFetch, new Date(NOW.getTime() + 86_400_000));
    expect(again.asked).toHaveLength(2);
    const after = await onFile('sec_a');
    expect(after.at(-1)).toEqual([addDays(TODAY, 1), '101']);
    expect(after.filter(([d]) => d! < addDays(TODAY, -13))).toHaveLength(23);
  });

  it('drops a price the market has no close for, and days that are no longer recent', async () => {
    await hold();
    await put(
      // Old enough for no history to be asked for.
      ['sec_a', '2024-11-29', '80'],
      // Two readings of one month, long ago: only the later one stays.
      ['sec_a', '2026-08-11', '90'],
      ['sec_a', '2026-08-31', '91'],
      // A Saturday, left by a sync.
      ['sec_a', '2026-10-31', '99'],
    );
    await night(market({ [YAHOO]: (url) => chart(url, () => 100) }).doFetch);
    const dates = (await onFile('sec_a')).map(([d]) => d);
    expect(dates.slice(0, 3)).toEqual(['2024-11-29', '2026-08-31', '2026-10-22']);
    expect(dates).not.toContain('2026-10-31');
  });

  it("leaves a sync's price for a day the service does not have yet", async () => {
    await hold();
    await put(['sec_a', '2024-11-29', '80'], ['sec_a', TODAY, '100.5']);
    const yesterday = addDays(TODAY, -1);
    await night(
      market({
        [YAHOO]: (url) => {
          url.searchParams.set('period2', String(Date.parse(`${yesterday}T23:00:00Z`) / 1000));
          return chart(url, () => 100);
        },
      }).doFetch,
    );
    expect((await onFile('sec_a')).slice(-2)).toEqual([
      [yesterday, '100'],
      [TODAY, '100.5'],
    ]);
  });

  it('reads the past again after a split', async () => {
    await hold({}, '10.10');
    await put(
      ['sec_a', '2024-11-29', '80'],
      ['sec_a', addDays(TODAY, -2), '100'],
      ['sec_a', addDays(TODAY, -1), '10.05'],
    );
    const m = market({ [YAHOO]: (url) => chart(url, () => 10) });
    await night(m.doFetch);
    expect(m.asked.filter((a) => a.endsWith('ACME'))).toHaveLength(2);
    expect((await onFile('sec_a')).every(([, close]) => close === '10')).toBe(true);
  });

  it.each([
    ['another currency', 'EUR', 100],
    ['a price nowhere near what the broker says', 'USD', 3],
  ])('takes nothing in %s', async (_what, currency, close) => {
    await hold();
    await night(market({ [YAHOO]: (url) => chart(url, () => close, currency) }).doFetch);
    expect(await onFile('sec_a')).toEqual([]);
  });

  it('writes Indian listings, coins and share classes the way the service does', async () => {
    await hold({ id: 'sec_1', symbol: 'RELIANCE', exchange: 'NSE', currency: 'INR' });
    await hold({ id: 'sec_2', symbol: 'TCS', exchange: 'BSE', currency: 'INR' });
    await hold({ id: 'sec_3', symbol: 'BTC', exchange: 'CRYPTO', type: 'crypto' });
    await hold({ id: 'sec_4', symbol: 'BRK.B', exchange: 'NYSE' });
    // Money, options and single bonds have no such price.
    await hold({ id: 'sec_5', symbol: 'CUR:USD', type: 'cash' });
    await hold({ id: 'sec_6', symbol: 'ACME 270115C00100000', type: 'option' });
    await hold({ id: 'sec_7', symbol: '912828ZT0', type: 'bond' });
    const m = market({
      [YAHOO]: (url) => chart(url, () => 100, /\.(NS|BO)$/.test(url.pathname) ? 'INR' : 'USD'),
    });
    await night(m.doFetch);
    expect(m.asked.map((a) => a.split(' ')[1]).sort()).toEqual([
      'BRK-B',
      'BTC-USD',
      'RELIANCE.NS',
      'SPY',
      'TCS.BO',
    ]);
    for (const id of ['sec_1', 'sec_2', 'sec_3', 'sec_4'])
      expect(await onFile(id)).not.toHaveLength(0);
  });

  it('goes on with the next service that has a key, and leaves one that is down alone', async () => {
    await hold({ id: 'sec_a' });
    await hold({ id: 'sec_b', symbol: 'BETA' });
    await put(['sec_a', '2024-11-29', '80'], ['sec_b', '2024-11-29', '80']);
    await db
      .prepare(
        "INSERT INTO securities VALUES ('sec_z', 'SPY', 'S&P 500', 'etf', NULL, 'USD', NULL, 'us_stocks', 1)",
      )
      .run();
    await put(['sec_z', '2024-11-29', '80']);
    const m = market({
      [YAHOO]: () =>
        new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '60' } }),
      'api.tiingo.com': () =>
        Response.json([
          { date: `${addDays(TODAY, -1)}T00:00:00.000Z`, close: 100.25 },
          { date: `${TODAY}T00:00:00.000Z`, close: 101 },
        ]),
    });
    await night(m.doFetch, NOW, { ...testEnv, TIINGO_API_TOKEN: 'invented' } as typeof testEnv);
    expect(m.asked.filter((a) => a.startsWith(YAHOO))).toHaveLength(1);
    expect((await onFile('sec_a')).at(-1)).toEqual([TODAY, '101']);
    expect((await onFile('sec_b')).at(-1)).toEqual([TODAY, '101']);
  });

  it('changes nothing and goes on with the night when no service answers', async () => {
    await hold();
    await put(['sec_a', '2024-11-29', '80'], ['sec_a', TODAY, '100']);
    await night(market({ [YAHOO]: () => new Response('no', { status: 403 }) }).doFetch);
    expect(await onFile('sec_a')).toEqual([
      ['2024-11-29', '80'],
      [TODAY, '100'],
    ]);
  });

  it('compares with an S&P 500 fund you hold yourself', async () => {
    await hold({ id: 'sec_mine', symbol: 'SPY', exchange: 'ARCA' });
    await night(market({ [YAHOO]: (url) => chart(url, () => 100) }).doFetch);
    expect(await selectAll(db, securitiesTable)).toMatchObject([
      { id: 'sec_mine', isBenchmark: true },
    ]);
  });

  it('also follows what was sold in the last two years', async () => {
    await insertStatement(db, securitiesTable, security()).run();
    await insertStatement(db, activitiesTable, {
      id: 'act_1',
      accountId: 'acc_broker',
      securityId: 'sec_a',
      type: 'sell',
      date: addMonths(TODAY, -3),
      quantity: '1',
      price: '100',
      amount: 10_000,
      fees: 0,
      currency: 'USD',
      splitRatio: null,
      externalId: null,
      source: 'connector',
    }).run();
    await insertStatement(db, securitiesTable, security({ id: 'sec_old', symbol: 'OLD' })).run();
    const m = market({ [YAHOO]: (url) => chart(url, () => 100) });
    await night(m.doFetch);
    expect(m.asked).toEqual([`${YAHOO} ACME`]);
  });
});
