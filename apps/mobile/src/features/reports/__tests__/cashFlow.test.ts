import {
  buildTreatmentContext,
  DEFAULT_MONEY_POLICIES,
  summarizeSpending,
  type FxRate,
  type Transaction,
  type TransferLink,
} from '@manaclaude/shared';
import { SAMPLE_CATEGORIES, SAMPLE_CATEGORY_GROUPS } from '@manaclaude/shared/sample';
import {
  breakdownByGroup,
  buildCashFlow,
  flowData,
  topWithOther,
  transactionsForCategory,
  UNCATEGORIZED_GROUP,
} from '../cashFlow';
import { monthsBetween, periodBefore, resolvePeriod } from '../period';
import { txn } from './txn';

const link: TransferLink = {
  id: 'lnk_1',
  outTransactionId: 'pay_out',
  inTransactionId: 'pay_in',
  outAmount: -50_000,
  outCurrency: 'USD',
  inAmount: 50_000,
  inCurrency: 'USD',
  impliedRate: 1,
  status: 'confirmed',
  kind: 'card_payment',
  matchScore: 1,
  matchedBy: 'user',
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
} as TransferLink;

const rates: FxRate[] = [];
const transactions: Transaction[] = [
  txn({ date: '2026-10-01', amount: 500_000, categoryId: 'cat_paycheck' }),
  txn({ date: '2026-11-01', amount: 500_000, categoryId: 'cat_paycheck' }),
  txn({ date: '2026-11-15', amount: 2_500, categoryId: 'cat_interest' }),
  txn({ date: '2026-10-03', amount: -180_000, categoryId: 'cat_rent' }),
  txn({ date: '2026-11-03', amount: -180_000, categoryId: 'cat_rent' }),
  txn({ date: '2026-11-05', amount: -12_000, categoryId: 'cat_groceries' }),
  txn({ date: '2026-11-06', amount: -3_000, categoryId: 'cat_dining' }),
  txn({ date: '2026-11-07', amount: -1_000 }),
  // Left out everywhere: excluded, a split parent, a linked card payment, a transfer.
  txn({ date: '2026-11-08', amount: -99_000, categoryId: 'cat_groceries', excluded: true }),
  txn({ date: '2026-11-09', amount: -77_000, categoryId: 'cat_dining', isSplitParent: true }),
  txn({ id: 'pay_out', date: '2026-11-10', amount: -50_000, transferLinkId: 'lnk_1' }),
  txn({ id: 'pay_in', date: '2026-11-10', amount: 50_000, transferLinkId: 'lnk_1' }),
  txn({ date: '2026-11-11', amount: 40_000, kind: 'transfer' }),
  // Outside the period.
  txn({ date: '2026-12-01', amount: -5_000, categoryId: 'cat_groceries' }),
];
const data = { transactions, fxRates: rates };
const ctx = buildTreatmentContext(DEFAULT_MONEY_POLICIES, SAMPLE_CATEGORIES, [link]);
const categoriesById = new Map(SAMPLE_CATEGORIES.map((c) => [c.id, c]));

describe('periods', () => {
  const today = '2026-12-14';
  it('resolves every preset', () => {
    expect(resolvePeriod('this_month', today)).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-14',
      months: ['2026-12'],
    });
    expect(resolvePeriod('last_month', today)).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
      label: 'November 2026',
    });
    expect(resolvePeriod('last_3_months', today).months).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(resolvePeriod('this_year', today).from).toBe('2026-01-01');
    expect(resolvePeriod('last_12_months', today)).toMatchObject({
      from: '2026-01-01',
      to: '2026-12-14',
    });
    expect(resolvePeriod('last_12_months', today).months).toHaveLength(12);
  });

  it('orders a custom range and stops it at today', () => {
    const p = resolvePeriod('custom', today, { from: '2027-02', to: '2026-09' });
    expect(p.from).toBe('2026-09-01');
    expect(p.to).toBe('2026-12-14');
    expect(p.months).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(monthsBetween('2026-11', '2027-01')).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('compares with as many months right before, up to the same day', () => {
    const before = (preset: Parameters<typeof periodBefore>[0], on: string) =>
      periodBefore(preset, resolvePeriod(preset, on), on);
    expect(before('this_month', today)).toMatchObject({ from: '2026-11-01', to: '2026-11-14' });
    expect(before('last_month', today)).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
    expect(before('last_3_months', today)).toMatchObject({ from: '2026-07-01', to: '2026-09-14' });
    expect(before('last_12_months', today)).toMatchObject({
      from: '2025-01-01',
      to: '2025-12-14',
    });
  });

  it('compares this year with the same days last year', () => {
    const on = '2026-11-05';
    expect(periodBefore('this_year', resolvePeriod('this_year', on), on)).toMatchObject({
      from: '2025-01-01',
      to: '2025-11-05',
    });
    const newYear = '2026-01-03';
    expect(periodBefore('this_year', resolvePeriod('this_year', newYear), newYear)).toMatchObject({
      from: '2025-01-01',
      to: '2025-01-03',
    });
  });

  it('ends on the last day of a month that is shorter, or that was over', () => {
    const on = '2026-03-30';
    expect(periodBefore('this_month', resolvePeriod('this_month', on), on).to).toBe('2026-02-28');
    const lastDay = '2026-04-30';
    expect(periodBefore('this_month', resolvePeriod('this_month', lastDay), lastDay).to).toBe(
      '2026-03-31',
    );
  });
});

describe('buildCashFlow', () => {
  const report = buildCashFlow(data, ctx, {
    from: '2026-10-01',
    to: '2026-11-30',
    months: ['2026-10', '2026-11'],
    currency: 'USD',
  });

  it('agrees with summarizeSpending and leaves transfers, payments, splits and excluded out', () => {
    const summary = summarizeSpending(transactions, ctx, {
      from: '2026-10-01',
      to: '2026-11-30',
      currency: 'USD',
      rates,
    });
    expect(report.income).toBe(summary.income);
    expect(report.spending).toBe(summary.spending);
    expect(report.income).toBe(1_002_500);
    expect(report.spending).toBe(376_000);
    expect(report.net).toBe(626_500);
    expect(report.savingsRate).toBeCloseTo(626_500 / 1_002_500);
  });

  it('splits income by category and totals each month', () => {
    expect(report.incomeByCategory).toEqual({ cat_paycheck: 1_000_000, cat_interest: 2_500 });
    expect(report.spendingByCategory).toEqual({
      cat_rent: 360_000,
      cat_groceries: 12_000,
      cat_dining: 3_000,
      uncategorized: 1_000,
    });
    expect(report.months).toEqual([
      { month: '2026-10', income: 500_000, spending: 180_000 },
      { month: '2026-11', income: 502_500, spending: 196_000 },
    ]);
  });

  it('has no savings rate without income', () => {
    const r = buildCashFlow(data, ctx, {
      from: '2026-12-01',
      to: '2026-12-31',
      months: ['2026-12'],
      currency: 'USD',
    });
    expect(r.savingsRate).toBeNull();
    expect(r.spending).toBe(5_000);
  });

  it('groups categories, biggest first, with shares', () => {
    const groups = breakdownByGroup(
      report.spendingByCategory,
      report.spending,
      categoriesById,
      SAMPLE_CATEGORY_GROUPS,
    );
    expect(groups.map((g) => g.name)).toEqual(['Housing', 'Food', 'Uncategorized']);
    const food = groups[1];
    expect(food?.amount).toBe(15_000);
    expect(food?.categories.map((c) => c.categoryId)).toEqual(['cat_groceries', 'cat_dining']);
    expect(food?.share).toBeCloseTo(15_000 / 376_000);
    expect(groups[2]?.groupId).toBe(UNCATEGORIZED_GROUP);
    const total = groups.reduce((s, g) => s + g.amount, 0);
    expect(total).toBe(report.spending);
  });

  it('lists the transactions behind a category amount', () => {
    const list = transactionsForCategory(data, ctx, {
      from: '2026-10-01',
      to: '2026-11-30',
      categoryId: 'cat_groceries',
      side: 'spending',
      currency: 'USD',
    });
    expect(list.map((t) => t.amount)).toEqual([-12_000]);
    const none = transactionsForCategory(data, ctx, {
      from: '2026-10-01',
      to: '2026-11-30',
      categoryId: 'uncategorized',
      side: 'income',
      currency: 'USD',
    });
    expect(none).toEqual([]);
  });
});

describe('flowData', () => {
  const groups = (amounts: number[]) =>
    amounts.map((amount, i) => ({
      groupId: `g${i}`,
      name: `Group ${i}`,
      amount,
      share: null,
      color: 'c1' as const,
      categories: [],
    }));

  it('adds Saved when income is larger, and folds small boxes into Other', () => {
    const f = flowData(
      { cat_paycheck: 10_000, cat_interest: 100, cat_dividends: 50 },
      groups([4_000, 2_000, 1_000, 500, -300]),
      categoriesById,
      3,
    );
    expect(f.sources.map((s) => [s.label, s.value])).toEqual([
      ['Paycheck', 10_000],
      ['Interest', 100],
      ['Dividends', 50],
    ]);
    expect(f.uses.map((u) => [u.key, u.value])).toEqual([
      ['out:g0', 4_000],
      ['out:g1', 2_000],
      ['out:other', 1_500],
      ['out:saved', 2_650],
    ]);
    expect(f.total).toBe(10_150);
  });

  it('adds From savings when spending is larger', () => {
    const f = flowData({ cat_paycheck: 1_000 }, groups([1_500]), categoriesById, 5);
    expect(f.sources.map((s) => [s.key, s.value])).toEqual([
      ['in:cat_paycheck', 1_000],
      ['in:savings', 500],
    ]);
    expect(f.uses.map((u) => u.key)).toEqual(['out:g0']);
    expect(f.total).toBe(1_500);
  });

  it('keeps every item when there are few enough', () => {
    const items = [
      { key: 'a', label: 'A', value: 1, color: 'c1' as const },
      { key: 'b', label: 'B', value: 0, color: 'c1' as const },
    ];
    expect(topWithOther(items, 5, 'other').map((i) => i.key)).toEqual(['a']);
  });
});
