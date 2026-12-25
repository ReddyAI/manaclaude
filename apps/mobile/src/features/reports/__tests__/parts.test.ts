import {
  buildTreatmentContext,
  DEFAULT_MONEY_POLICIES,
  summarizeSpending,
  type Account,
  type Tag,
} from '@manaclaude/shared';
import { SAMPLE_CATEGORIES } from '@manaclaude/shared/sample';
import { partsBy } from '../breakdown';
import { categoryByMonth, monthsAround, usualMonth, yearSoFar } from '../category';
import { countedTransactions, firstMonth } from '../counted';
import { changeText, formatShare } from '../format';
import { txn } from './txn';

const TAGS = [{ id: 'tag_trip', name: 'Trip', color: 'c3' }] as Tag[];
const transactions = [
  txn({
    id: 'a',
    date: '2026-10-02',
    amount: -4_000,
    name: 'Corner Shop',
    categoryId: 'cat_groceries',
    tagIds: ['tag_trip'],
  }),
  txn({
    id: 'b',
    date: '2026-10-09',
    amount: -2_000,
    name: 'Corner Shop',
    categoryId: 'cat_groceries',
  }),
  // Its refund comes off the shop it came from.
  txn({
    id: 'c',
    date: '2026-10-10',
    amount: 500,
    name: 'Corner Shop',
    categoryId: 'cat_groceries',
    kind: 'regular',
  }),
  txn({
    id: 'd',
    date: '2026-10-11',
    amount: -9_000,
    name: 'Big Store',
    categoryId: 'cat_shopping',
    accountId: 'acc_card',
  }),
  // A split: the parent is left out, its parts go by the parent's name.
  txn({ id: 'p', date: '2026-10-12', amount: -3_000, name: 'Big Store', isSplitParent: true }),
  txn({
    id: 'p1',
    date: '2026-10-12',
    amount: -1_000,
    name: 'Soap',
    categoryId: 'cat_groceries',
    splitParentId: 'p',
  }),
  txn({
    id: 'p2',
    date: '2026-10-12',
    amount: -2_000,
    name: 'Cable',
    categoryId: 'cat_shopping',
    splitParentId: 'p',
  }),
  txn({ id: 'e', date: '2026-10-15', amount: 300_000, name: 'Pay', categoryId: 'cat_paycheck' }),
  txn({ id: 'f', date: '2026-10-16', amount: -50_000, name: 'Move', kind: 'transfer' }),
  txn({
    id: 'g',
    date: '2026-09-04',
    amount: -1_500,
    name: 'Corner Shop',
    categoryId: 'cat_groceries',
  }),
];
const data = { transactions, fxRates: [] };
const ctx = buildTreatmentContext(DEFAULT_MONEY_POLICIES, SAMPLE_CATEGORIES, []);
const lookups = {
  transactionsById: new Map(transactions.map((t) => [t.id, t])),
  accountsById: new Map([
    ['acc_check', { id: 'acc_check', name: 'Checking', type: 'checking' } as Account],
    ['acc_card', { id: 'acc_card', name: 'Card', type: 'credit_card' } as Account],
  ]),
  categoriesById: new Map(SAMPLE_CATEGORIES.map((c) => [c.id, c])),
};
const october = { from: '2026-10-01', to: '2026-10-31', currency: 'USD' } as const;
const september = { from: '2026-09-01', to: '2026-09-30', currency: 'USD' } as const;
const now = countedTransactions(data, ctx, october);
const before = countedTransactions(data, ctx, september);
const parts = (by: 'shop' | 'account' | 'tag', side: 'spending' | 'income' = 'spending') =>
  partsBy(by, side, now, before, lookups, TAGS);

describe('what a report is made of', () => {
  it('adds up to the same totals as the report, whatever it is sorted by', () => {
    const totals = summarizeSpending(transactions, ctx, { ...october, rates: [] });
    for (const by of ['shop', 'account'] as const) {
      expect(parts(by).reduce((s, p) => s + p.amount, 0)).toBe(totals.spending);
      expect(parts(by, 'income').reduce((s, p) => s + p.amount, 0)).toBe(totals.income);
    }
  });

  it('puts a split under the shop it was paid at, and a refund against its shop', () => {
    expect(parts('shop').map((p) => [p.name, p.amount, p.count])).toEqual([
      ['Big Store', 12_000, 3],
      ['Corner Shop', 5_500, 3],
    ]);
  });

  it('compares each part with the period before', () => {
    expect(parts('shop').map((p) => p.previous)).toEqual([0, 1_500]);
    expect(partsBy('shop', 'spending', now, null, lookups, TAGS)[0]!.previous).toBeNull();
  });

  it('says what a part is a share of and which transactions are behind it', () => {
    const [store] = parts('shop');
    expect(store!.share).toBeCloseTo(12_000 / 17_500);
    expect(store!.filter).toEqual({ names: ['Big Store'] });
    expect(parts('account').map((p) => [p.name, p.filter])).toEqual([
      ['Card', { accountIds: ['acc_card'] }],
      ['Checking', { accountIds: ['acc_check'] }],
    ]);
  });

  it('keeps what has no tag apart, and never counts a person as a tag', () => {
    const withPerson = [
      ...transactions,
      txn({ id: 'h', date: '2026-10-20', amount: -700, name: 'Taxi', tagIds: ['tag_person_ravi'] }),
    ];
    const counted = countedTransactions({ transactions: withPerson, fxRates: [] }, ctx, october);
    const tags = partsBy('tag', 'spending', counted, null, lookups, TAGS);
    expect(tags.map((p) => [p.name, p.amount, p.filter])).toEqual([
      ['No tag', 14_200, {}],
      ['Trip', 4_000, { tagIds: ['tag_trip'] }],
    ]);
  });

  it('drops a category whose refunds outweigh it when that is the rule', () => {
    const list = [
      txn({ date: '2026-10-02', amount: -1_000, name: 'Shoes', categoryId: 'cat_shopping' }),
      txn({ date: '2026-10-05', amount: 4_000, name: 'Shoes', categoryId: 'cat_shopping' }),
      txn({ date: '2026-10-06', amount: -2_500, name: 'Lunch', categoryId: 'cat_dining' }),
    ];
    const floored = buildTreatmentContext(
      { ...DEFAULT_MONEY_POLICIES, categoryFloor: 'zero' },
      SAMPLE_CATEGORIES,
      [],
    );
    const counted = countedTransactions({ transactions: list, fxRates: [] }, floored, october);
    expect(counted.map((c) => c.txn.name)).toEqual(['Lunch']);
    expect(summarizeSpending(list, floored, { ...october, rates: [] }).spending).toBe(2_500);
  });

  it('knows how far back the history goes', () => {
    expect(firstMonth(transactions)).toBe('2026-09');
    expect(firstMonth([])).toBeNull();
  });
});

describe('one category over time', () => {
  const byMonth = new Map([
    ['2025-03', 30_000],
    ['2026-01', 10_000],
    ['2026-02', 20_000],
    ['2026-03', 60_000],
  ]);

  it('sums a category per month, refunds taken off', () => {
    const sums = categoryByMonth({ ...data } as never, ctx, {
      categoryId: 'cat_groceries',
      side: 'spending',
      currency: 'USD',
    });
    expect([...sums.entries()].sort()).toEqual([
      ['2026-09', 1_500],
      ['2026-10', 6_500],
    ]);
  });

  it('shows the twelve months up to now, and turns the page for older ones', () => {
    expect(monthsAround('2026-12', '2026-12')).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(monthsAround('2026-01', '2026-12')[0]).toBe('2026-01');
    const older = monthsAround('2025-12', '2026-12');
    expect([older[0], older[11]]).toEqual(['2025-01', '2025-12']);
  });

  it('averages the full months before, never the one the history starts in', () => {
    // January to March, with nothing at all in the months in between.
    expect(usualMonth(byMonth, '2026-04', '2025-12')).toEqual({ amount: 30_000, months: 3 });
    // Twelve at most: March 2025 is thirteen months back.
    expect(usualMonth(byMonth, '2026-04', '2024-01')).toEqual({ amount: 7_500, months: 12 });
    expect(usualMonth(byMonth, '2026-04', '2026-02')).toBeNull();
    expect(usualMonth(byMonth, '2026-04', null)).toBeNull();
  });

  it('adds a year up to a month', () => {
    expect(yearSoFar(byMonth, '2026-02')).toBe(30_000);
    expect(yearSoFar(byMonth, '2025-12')).toBe(30_000);
  });
});

describe('the words beside an amount', () => {
  it('says how it compares', () => {
    expect(changeText(12_000, 8_000, 'USD')).toBe('$40 more');
    expect(changeText(8_000, 12_000, 'USD')).toBe('$40 less');
    expect(changeText(8_040, 8_000, 'USD')).toBe('the same');
    expect(changeText(8_000, 0, 'USD')).toBe('none before');
    expect(formatShare(0.0456)).toBe('4.6%');
    expect(formatShare(0.456)).toBe('46%');
    expect(formatShare(null)).toBe('');
  });
});
