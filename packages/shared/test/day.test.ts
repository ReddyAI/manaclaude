import { describe, expect, it } from 'vitest';
import {
  closesBySecurity,
  dayMove,
  marketOf,
  monthEnds,
  tradingDay,
  type Holding,
  type InvestmentActivity,
  type PricePoint,
  type Security,
} from '../src';

const at = (iso: string) => new Date(iso);

describe('the trading day a price belongs to', () => {
  it('is the last session for a US price until New York opens', () => {
    // Thursday, Nov 5, 2026: winter time, so 09:30 in New York is 14:30 UTC.
    expect(tradingDay('us', at('2026-11-05T14:29:00Z'))).toBe('2026-11-04');
    expect(tradingDay('us', at('2026-11-05T14:30:00Z'))).toBe('2026-11-05');
    // Late in the evening in New York it is already the next day in UTC.
    expect(tradingDay('us', at('2026-11-06T03:00:00Z'))).toBe('2026-11-05');
  });

  it('follows summer time in New York', () => {
    // The clocks go forward on Mar 8 and back on Nov 1 in 2026.
    expect(tradingDay('us', at('2026-07-01T13:30:00Z'))).toBe('2026-07-01');
    expect(tradingDay('us', at('2026-07-01T13:29:00Z'))).toBe('2026-06-30');
    expect(tradingDay('us', at('2026-03-06T13:45:00Z'))).toBe('2026-03-05');
    expect(tradingDay('us', at('2026-03-09T13:45:00Z'))).toBe('2026-03-09');
    expect(tradingDay('us', at('2026-10-30T13:45:00Z'))).toBe('2026-10-30');
    expect(tradingDay('us', at('2026-11-02T13:45:00Z'))).toBe('2026-10-30');
  });

  it('is Friday all weekend and until Monday opens', () => {
    expect(tradingDay('us', at('2026-11-07T18:00:00Z'))).toBe('2026-11-06');
    expect(tradingDay('us', at('2026-11-08T18:00:00Z'))).toBe('2026-11-06');
    expect(tradingDay('us', at('2026-11-09T12:00:00Z'))).toBe('2026-11-06');
  });

  it('uses the time in India for NSE and BSE, and UTC for coins', () => {
    // 09:15 in Mumbai is 03:45 UTC.
    expect(tradingDay('india', at('2026-11-05T03:44:00Z'))).toBe('2026-11-04');
    expect(tradingDay('india', at('2026-11-05T03:45:00Z'))).toBe('2026-11-05');
    expect(tradingDay('india', at('2026-11-09T03:00:00Z'))).toBe('2026-11-06');
    expect(tradingDay('crypto', at('2026-11-08T00:01:00Z'))).toBe('2026-11-08');
  });

  it('knows the market from the exchange, the kind and the currency', () => {
    const m = (exchange: string | null, type: Security['type'], currency: string) =>
      marketOf({ exchange, type, currency });
    expect(m('NSE', 'equity', 'INR')).toBe('india');
    expect(m(null, 'mutual_fund', 'INR')).toBe('india');
    expect(m('CRYPTO', 'crypto', 'INR')).toBe('crypto');
    expect(m(null, 'crypto', 'USD')).toBe('crypto');
    expect(m(null, 'mutual_fund', 'USD')).toBe('us');
    expect(m('ARCA', 'etf', 'USD')).toBe('us');
  });
});

const vti: Security = {
  id: 'sec_vti',
  symbol: 'VTI',
  name: 'Total Stock Market ETF',
  type: 'etf',
  exchange: 'ARCA',
  currency: 'USD',
  isin: null,
  assetClass: 'us_stocks',
  isBenchmark: false,
};
const holding = (over: Partial<Holding> = {}): Holding => ({
  id: 'h1',
  accountId: 'acc',
  securityId: 'sec_vti',
  quantity: '10',
  price: '303',
  // Thursday evening in New York.
  priceAsOf: '2026-11-05T22:00:00.000Z',
  marketValue: 303_000,
  costBasis: null,
  currency: 'USD',
  source: 'connector',
  ...over,
});
const close = (date: string, price: string, currency = 'USD'): PricePoint => ({
  securityId: 'sec_vti',
  date,
  close: price,
  currency,
});
const act = (over: Partial<InvestmentActivity>): InvestmentActivity => ({
  id: 'a',
  accountId: 'acc',
  securityId: 'sec_vti',
  type: 'buy',
  date: '2026-11-05',
  quantity: null,
  price: null,
  amount: 0,
  fees: 0,
  currency: 'USD',
  splitRatio: null,
  externalId: null,
  source: 'connector',
  ...over,
});

it('keeps the last day of each month, and the newest', () => {
  const days = ['2026-09-30', '2026-10-05', '2026-10-30', '2026-11-03', '2026-11-04'];
  expect(monthEnds(days.map((date) => ({ date }))).map((p) => p.date)).toEqual([
    '2026-09-30',
    '2026-10-30',
    '2026-11-04',
  ]);
});

describe('what a position moved on its last trading day', () => {
  const closes = closesBySecurity([
    close('2026-11-05', '303'),
    close('2026-11-04', '300'),
    close('2026-10-31', '310'),
  ]);

  it('compares the price with the close of the trading day before', () => {
    expect(dayMove(holding(), vti, closes)).toEqual({
      day: '2026-11-05',
      change: 3_000,
      pct: expect.closeTo(0.01, 10),
      currency: 'USD',
    });
  });

  it('says nothing without a close from the days before', () => {
    expect(dayMove(holding(), vti, closesBySecurity([]))).toBeNull();
    expect(dayMove(holding(), vti, closesBySecurity([close('2026-11-05', '303')]))).toBeNull();
    // A month-old close is no comparison for a day.
    expect(dayMove(holding(), vti, closesBySecurity([close('2026-10-05', '280')]))).toBeNull();
    // Nor is one in another currency, or a price nobody gave.
    expect(
      dayMove(holding(), vti, closesBySecurity([close('2026-11-04', '25000', 'INR')])),
    ).toBeNull();
    expect(dayMove(holding({ price: '0' }), vti, closes)).toBeNull();
    expect(dayMove(holding({ quantity: '0' }), vti, closes)).toBeNull();
  });

  it('reaches back over a long weekend', () => {
    // Tuesday after a holiday Monday, with the last close on Thursday.
    const move = dayMove(
      holding({ priceAsOf: '2026-11-10T22:00:00.000Z' }),
      vti,
      closesBySecurity([close('2026-11-05', '300')]),
    );
    expect(move).toMatchObject({ day: '2026-11-10', change: 3_000 });
  });

  it('takes a split out of the close before it', () => {
    const move = dayMove(
      holding({ quantity: '100', price: '30.30', marketValue: 303_000 }),
      vti,
      closes,
      [act({ type: 'split', splitRatio: '10' })],
    );
    expect(move?.change).toBe(3_000);
    expect(move?.pct).toBeCloseTo(0.01, 10);
  });

  it('does not take a split out of a close that is in new units already', () => {
    const move = dayMove(holding(), vti, closes, [act({ type: 'split', splitRatio: '10' })]);
    expect(move?.change).toBe(3_000);
  });

  it('counts units bought that day from what they cost', () => {
    // 6 were held overnight (+3 each); 4 came in at 304 and are down 1 each.
    const move = dayMove(holding(), vti, closes, [
      act({ quantity: '4', price: '304' }),
      // Bought in another account, or before the last close: no part of it.
      act({ quantity: '5', price: '1', accountId: 'other' }),
      act({ quantity: '5', price: '1', date: '2026-11-04' }),
    ]);
    expect(move?.change).toBe(1_400);
    expect(move?.pct).toBeCloseTo(0.01, 10);
  });

  it('keeps to the minor units of the currency', () => {
    const yen = { ...vti, currency: 'JPY' };
    const move = dayMove(
      holding({ currency: 'JPY' }),
      yen,
      closesBySecurity([close('2026-11-04', '300', 'JPY')]),
    );
    expect(move?.change).toBe(30);
  });
});
