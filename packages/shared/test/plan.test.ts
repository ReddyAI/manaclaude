import { describe, expect, it } from 'vitest';
import {
  billCharges,
  billsNow,
  buildTreatmentContext,
  costsIn,
  DEFAULT_MONEY_POLICIES,
  incomeSetFor,
  maybePaidWith,
  monthPlan,
  type FxRate,
  type MonthPlanInput,
  type PlannedCost,
  type RecurringItem,
  type Transaction,
} from '../src';
import { CATEGORIES, txn } from './fixtures';

/** What a month has to spend. Invented data only. */

const TODAY = '2026-10-15';
const treatment = buildTreatmentContext(DEFAULT_MONEY_POLICIES, CATEGORIES, []);

const recurring = (patch: Partial<RecurringItem> & Pick<RecurringItem, 'id'>): RecurringItem => ({
  name: patch.id,
  merchantId: null,
  categoryId: null,
  accountId: 'acc_checking',
  kind: 'bill',
  frequency: 'monthly',
  expectedAmount: -10_000,
  currency: 'USD',
  isVariable: false,
  nextDueDate: null,
  lastDate: null,
  status: 'active',
  decision: null,
  priceHistory: [],
  detectedBy: 'rule',
  aiConfidence: 1,
  ...patch,
});

const charge = (id: string, date: string, amount: number, patch: Partial<Transaction> = {}) =>
  txn({ recurringId: id, name: id, rawName: id, date, amount, ...patch });

const cost = (patch: Partial<PlannedCost> = {}): PlannedCost => ({
  id: 'pc_1',
  name: 'Flight',
  amount: 40_000,
  currency: 'USD',
  date: '2026-10-28',
  ...patch,
});

function plan(
  items: RecurringItem[],
  transactions: Transaction[],
  patch: Partial<MonthPlanInput> = {},
) {
  const newestFirst = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
  const charges = billCharges(items, newestFirst);
  return monthPlan({
    month: '2026-10',
    today: TODAY,
    currency: 'USD',
    rates: [],
    items: billsNow(items, charges),
    charges,
    transactions: newestFirst,
    treatment,
    shared: { purchases: new Map() },
    savings: null,
    ...patch,
  });
}

const PAY = recurring({
  id: 'pay',
  kind: 'income',
  frequency: 'biweekly',
  expectedAmount: 200_000,
  nextDueDate: '2026-10-16',
  lastDate: '2026-10-02',
});
const paid = (date: string) => charge('pay', date, 200_000, { categoryId: 'cat_paycheck' });

describe('what a month has to spend', () => {
  it('counts the paydays and bills that fall in it, paid or still to come', () => {
    const p = plan(
      [
        PAY,
        recurring({ id: 'rent', expectedAmount: -150_000, nextDueDate: '2026-11-01' }),
        recurring({ id: 'power', expectedAmount: -9_000, nextDueDate: '2026-10-20' }),
        recurring({ id: 'old', expectedAmount: -99_999, status: 'cancelled' }),
      ],
      [
        paid('2026-10-02'),
        charge('rent', '2026-10-01', -150_000),
        txn({ date: '2026-10-05', amount: -12_000, categoryId: 'cat_dining' }),
      ],
      { savings: { amount: 50_000, currency: 'USD' } },
    );
    // Paydays on the 2nd, 16th and 30th: this month has three.
    expect(p).toMatchObject({
      received: 200_000,
      payToCome: 400_000,
      income: 600_000,
      hasPay: true,
      incomeSetIn: null,
      billsPaid: 150_000,
      billsToCome: 9_000,
      savings: 50_000,
      leftToSpend: 600_000 - 159_000 - 50_000,
      spent: 12_000,
      remaining: 600_000 - 159_000 - 50_000 - 12_000,
    });
    expect(p.billList.map((b) => [b.item.id, b.paidOn, b.dueOn, b.amount])).toEqual([
      ['rent', ['2026-10-01'], [], 150_000],
      ['power', [], ['2026-10-20'], 9_000],
    ]);
  });

  it('counts a bill once, also when it is charged in a category you spend from', () => {
    const p = plan(
      [recurring({ id: 'meals', expectedAmount: -6_000, nextDueDate: '2026-11-03' })],
      [
        charge('meals', '2026-10-03', -6_500, { categoryId: 'cat_dining' }),
        txn({ date: '2026-10-04', amount: -3_000, categoryId: 'cat_dining' }),
      ],
    );
    expect(p.bills).toBe(6_500);
    expect(p.spent).toBe(3_000);
  });

  it('takes a share every month for a bill that comes less often', () => {
    const insurance = recurring({
      id: 'insurance',
      frequency: 'semiannual',
      expectedAmount: -60_000,
      nextDueDate: '2027-04-10',
      lastDate: '2026-10-10',
    });
    const landed = plan([insurance], [charge('insurance', '2026-10-10', -60_000)]);
    expect(landed).toMatchObject({ bills: 0, setAside: 10_000, spent: 0 });
    expect(landed.billList).toMatchObject([{ rare: true, amount: 10_000, paidOn: ['2026-10-10'] }]);
    expect(plan([insurance], [], { month: '2026-11' }).setAside).toBe(10_000);
    // One you cancelled takes no more shares, so its charge is a bill like any other.
    const cancelled = plan(
      [{ ...insurance, status: 'cancelled' }],
      [charge('insurance', '2026-10-10', -60_000)],
    );
    expect(cancelled).toMatchObject({ bills: 60_000, setAside: 0, spent: 0 });
  });

  it('still counts a late bill, and not one that stopped', () => {
    const late = recurring({ id: 'late', expectedAmount: -4_000, nextDueDate: '2026-10-09' });
    const stopped = recurring({ id: 'gone', expectedAmount: -7_000, nextDueDate: '2026-07-20' });
    const p = plan([late, stopped], []);
    expect(p.billsToCome).toBe(4_000);
    expect(p.billList.map((b) => b.dueOn)).toEqual([['2026-10-09']]);
    // Next month has the next one of each that still comes.
    expect(plan([late, stopped], [], { month: '2026-11' }).billsToCome).toBe(4_000);
  });

  it('shows a month gone by as it was, with nothing to come', () => {
    const p = plan(
      [PAY, recurring({ id: 'rent', expectedAmount: -150_000, nextDueDate: '2026-11-01' })],
      [
        paid('2026-09-04'),
        paid('2026-09-18'),
        charge('rent', '2026-09-01', -145_000),
        txn({ date: '2026-09-20', amount: -5_000 }),
        txn({ date: '2026-10-05', amount: -9_999 }),
      ],
      { month: '2026-09' },
    );
    expect(p).toMatchObject({
      income: 400_000,
      payToCome: 0,
      bills: 145_000,
      billsToCome: 0,
      spent: 5_000,
    });
  });

  it('counts your part of a bill you share', () => {
    const whole = charge('net', '2026-10-06', -9_000, { isSplitParent: true });
    const mine = txn({ date: '2026-10-06', amount: -3_000, splitParentId: whole.id });
    const p = plan([recurring({ id: 'net', nextDueDate: '2026-11-06' })], [whole, mine], {
      shared: {
        purchases: new Map([[whole.id, { whole, mine: [mine], myAmount: -3_000, others: [] }]]),
      },
    });
    expect(p).toMatchObject({ billsPaid: 3_000, spent: 0 });
  });

  it('adds other money that came in, and leaves out a charge you took out of reports', () => {
    const p = plan(
      [PAY, recurring({ id: 'gym', expectedAmount: -5_000, nextDueDate: '2026-11-04' })],
      [
        paid('2026-10-02'),
        txn({ date: '2026-10-08', amount: 2_500 }),
        charge('gym', '2026-10-04', -5_000, { excluded: true }),
      ],
    );
    expect(p.received).toBe(202_500);
    expect(p).toMatchObject({ bills: 0, spent: 0, billList: [] });
  });

  it('converts with the rates there are, and names the ones it misses', () => {
    const rate: FxRate = {
      base: 'USD',
      quote: 'INR',
      rate: 80,
      date: '2026-10-01',
      asOf: '2026-10-01T00:00:00.000Z',
      source: 'frankfurter_ecb',
    };
    const p = plan(
      [
        recurring({
          id: 'sip',
          currency: 'INR',
          expectedAmount: -800_000,
          nextDueDate: '2026-10-20',
        }),
        recurring({ id: 'sim', currency: 'CHF', nextDueDate: '2026-10-21' }),
      ],
      [],
      {
        rates: [rate],
        savings: { amount: 100, currency: 'GBP' },
        costs: [cost({ name: 'Watch', currency: 'CHF' })],
      },
    );
    expect(p.billsToCome).toBe(10_000);
    expect(p.missingRates).toEqual(['CHF', 'GBP']);
    expect(p.leftOut).toEqual([
      { name: 'sim', currency: 'CHF' },
      { name: 'Watch', currency: 'CHF' },
    ]);
  });
});

describe('income you set yourself', () => {
  const incomes = { '2026-08': { amount: 90_000, currency: 'USD' } };

  it('takes the place of what comes in, in its month', () => {
    const p = plan([PAY], [paid('2026-10-02')], {
      incomes: { ...incomes, '2026-10': { amount: 250_000, currency: 'USD' } },
    });
    expect(p).toMatchObject({ income: 250_000, incomeSetIn: '2026-10', received: 200_000 });
  });

  it('holds for later months only while no regular pay is known', () => {
    expect(incomeSetFor('2026-10', incomes, false)).toBe('2026-08');
    expect(incomeSetFor('2026-10', incomes, true)).toBeNull();
    expect(incomeSetFor('2026-07', incomes, false)).toBeNull();
    expect(plan([], [], { incomes })).toMatchObject({ income: 90_000, hasPay: false });
    expect(plan([PAY], [], { incomes }).income).toBe(400_000);
  });

  it('is what came in so far when nothing else is known', () => {
    expect(plan([], [txn({ amount: 30_000 })])).toMatchObject({ income: 30_000, hasPay: false });
  });
});

describe('planned costs', () => {
  it('are set aside in their month until they are paid', () => {
    const costs = [cost(), cost({ id: 'pc_2', amount: 5_000, date: '2026-10-03', paid: true })];
    expect(plan([], [], { costs })).toMatchObject({ planned: 40_000, leftToSpend: -40_000 });
    expect(plan([], [], { costs, month: '2026-11' }).planned).toBe(0);
  });

  it('move on with you when their month ends before they are paid', () => {
    const early = cost({ id: 'pc_0', date: '2026-08-20' });
    const settled = cost({ id: 'pc_3', date: '2026-08-21', paid: true });
    const later = cost({ id: 'pc_9', date: '2026-12-01' });
    const all = [later, cost(), settled, early];
    expect(costsIn(all, '2026-10', TODAY).map((c) => c.id)).toEqual(['pc_0', 'pc_1']);
    expect(costsIn(all, '2026-08', TODAY).map((c) => c.id)).toEqual(['pc_3']);
    expect(costsIn(all, '2026-12', TODAY).map((c) => c.id)).toEqual(['pc_9']);
  });

  it('point at a purchase that may have been it', () => {
    const near = txn({ date: '2026-10-22', amount: -41_250, name: 'Skylark Air' });
    const nearer = txn({ date: '2026-10-21', amount: -39_900, name: 'Skylark Air' });
    expect(maybePaidWith(cost(), [near, nearer], treatment)).toBe(nearer);
    expect(maybePaidWith(cost({ paid: true }), [near], treatment)).toBeNull();
    const not = [
      txn({ date: '2026-10-22', amount: -47_000 }),
      txn({ date: '2026-10-10', amount: -40_000 }),
      txn({ date: '2026-10-22', amount: 40_000 }),
      txn({ date: '2026-10-22', amount: -40_000, currency: 'INR' }),
      txn({ date: '2026-10-22', amount: -40_000, kind: 'transfer' }),
      charge('rent', '2026-10-22', -40_000),
    ];
    for (const t of not) expect(maybePaidWith(cost(), [t], treatment)).toBeNull();
  });

  it('leave out a shop you always go to', () => {
    const visits = ['2026-10-20', '2026-10-24', '2026-10-27'].map((date) =>
      txn({ date, amount: -4_900, name: 'Green Basket 12' }),
    );
    expect(maybePaidWith(cost({ amount: 5_000 }), visits, treatment)).toBeNull();
    expect(maybePaidWith(cost({ amount: 5_000 }), visits.slice(1), treatment)).not.toBeNull();
  });
});
