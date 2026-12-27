import { type FxRate, type Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { missingRatesText, rateRanges } from '../rateRanges';

/** Block V: how far back the Worker's day rates go, per currency. Invented data only. */

const rate = (quote: string, date: string, value = 1): FxRate => ({
  base: 'USD',
  quote,
  rate: value,
  asOf: `${date}T14:00:00.000Z`,
  date,
  source: 'frankfurter_ecb',
});
const txn = (id: string, currency: string, date: string): Transaction =>
  ({
    ...createSampleData({ today: '2026-11-05' }).transactions[0]!,
    id,
    currency,
    date,
  }) as Transaction;

const rates = [
  rate('INR', '2026-06-17', 87),
  rate('INR', '2026-11-04', 88),
  rate('EUR', '2026-09-01', 0.9),
];

describe('rateRanges', () => {
  it('gives each currency its oldest and newest day and what the rates are against', () => {
    const [eur, inr, usd] = rateRanges(
      {
        accounts: [],
        transactions: [
          txn('a', 'INR', '2026-08-01'),
          txn('b', 'EUR', '2026-10-01'),
          txn('c', 'USD', '2026-01-01'),
        ],
        fxRates: rates,
      },
      ['USD'],
    );
    expect(inr).toMatchObject({
      currency: 'INR',
      from: '2026-06-17',
      to: '2026-11-04',
      olderThanRates: false,
      noRate: false,
    });
    expect(eur).toMatchObject({ currency: 'EUR', from: '2026-09-01', to: '2026-09-01' });
    expect(usd).toMatchObject({
      currency: 'USD',
      oldestTransaction: null,
      olderThanRates: false,
    });
  });

  it('says when the oldest transaction is older than the oldest rate', () => {
    const [inr] = rateRanges(
      {
        accounts: [],
        transactions: [txn('a', 'INR', '2026-03-03'), txn('b', 'INR', '2026-09-03')],
        fxRates: rates,
      },
      ['USD'],
    );
    expect(inr).toMatchObject({ oldestTransaction: '2026-03-03', olderThanRates: true });
  });

  it('says nothing about older transactions on the oldest rate day itself', () => {
    const [inr] = rateRanges(
      { accounts: [], transactions: [txn('a', 'INR', '2026-06-17')], fxRates: rates },
      ['USD'],
    );
    expect(inr!.olderThanRates).toBe(false);
  });

  it('a report currency needs no rate for its own transactions, but does in Both mode', () => {
    const data = { accounts: [], transactions: [txn('c', 'USD', '2026-01-01')], fxRates: rates };
    expect(rateRanges(data, ['USD'])[0]).toMatchObject({
      olderThanRates: false,
    });
    expect(rateRanges(data, ['USD', 'INR'])[0]).toMatchObject({
      olderThanRates: true,
      oldestTransaction: '2026-01-01',
    });
  });

  it('knows a currency with no rate at all', () => {
    const [chf] = rateRanges(
      { accounts: [], transactions: [txn('a', 'CHF', '2026-10-01')], fxRates: rates },
      ['USD'],
    );
    expect(chf).toMatchObject({ noRate: true, from: null });
  });

  it('counts accounts as well as transactions, and skips hidden accounts', () => {
    const sample = createSampleData({ today: '2026-11-05' });
    const acc = (currency: string, hidden: boolean) => ({
      ...sample.accounts[0]!,
      currency,
      hidden,
    });
    const list = rateRanges(
      { accounts: [acc('GBP', false), acc('JPY', true)], transactions: [], fxRates: rates },
      ['USD'],
    );
    expect(list.map((r) => r.currency)).toEqual(['GBP']);
  });

  it('makes one line of what is missing, and none when nothing is', () => {
    const text = (...transactions: Transaction[]) =>
      missingRatesText(rateRanges({ accounts: [], transactions, fxRates: rates }, ['USD']));
    expect(text(txn('a', 'INR', '2026-08-01'), txn('b', 'USD', '2020-01-01'))).toBeNull();
    expect(text(txn('a', 'INR', '2026-03-03'))).toBe(
      'INR rates go back to Jun 17, 2026, and your oldest INR entry is from Mar 3, 2026. Older entries use the oldest rate.',
    );
    expect(text(txn('a', 'INR', '2026-08-01'), txn('b', 'CHF', '2026-10-01'))).toBe(
      'There is no rate for CHF, so totals leave that money out.',
    );
  });
});
