import type { Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { buildLookups } from '../../../data/selectors';
import { summarizeView } from '../viewSummary';

const base = createSampleData();
const lookups = buildLookups(base);

const purchase = base.transactions.find(
  (t) =>
    t.amount < -2000 &&
    t.currency === 'USD' &&
    t.kind === 'regular' &&
    !t.pending &&
    !t.isSplitParent &&
    !t.splitParentId &&
    !t.transferLinkId &&
    !t.excluded &&
    t.categoryId === 'cat_groceries',
)!;
const make = (id: string, patch: Partial<Transaction>): Transaction => ({
  ...purchase,
  id,
  originalAmount: patch.amount ?? purchase.amount,
  ...patch,
});

describe('what a list adds up to', () => {
  const list = [
    make('a', { amount: -40_00, date: '2026-10-02' }),
    make('b', { amount: -10_00, date: '2026-10-20' }),
    make('c', { amount: 500_00, date: '2026-10-05', kind: 'transfer', categoryId: null }),
  ];

  it('keeps money out and in apart, with the average, the largest and the dates', () => {
    const s = summarizeView(list, base, lookups, 'USD');
    expect(s).toMatchObject({
      out: 50_00,
      in: 500_00,
      net: 450_00,
      count: 3,
      average: 183_33,
      first: '2026-10-02',
      last: '2026-10-20',
      missingRate: 0,
    });
    expect(s.largest?.id).toBe('c');
  });

  it('says what counts by the money policies: a transfer is no income', () => {
    const s = summarizeView(list, base, lookups, 'USD');
    expect(s.spending).toBe(50_00);
    expect(s.income).toBe(0);
  });

  it("adds other currencies at the day's rate and counts the ones without a rate", () => {
    const s = summarizeView(
      [
        list[0]!,
        make('inr', { amount: -8_000_00, currency: 'INR', originalCurrency: 'INR' }),
        make('chf', { amount: -5_00, currency: 'CHF', originalCurrency: 'CHF' }),
      ],
      base,
      lookups,
      'USD',
    );
    expect(s.missingRate).toBe(1);
    expect(s.count).toBe(2);
    expect(s.out).toBeGreaterThan(40_00);
    expect(s.out).toBeLessThan(200_00);
  });

  it('is empty for an empty list', () => {
    expect(summarizeView([], base, lookups, 'USD')).toMatchObject({
      out: 0,
      in: 0,
      count: 0,
      average: 0,
      largest: null,
      first: null,
      spending: 0,
    });
  });
});
