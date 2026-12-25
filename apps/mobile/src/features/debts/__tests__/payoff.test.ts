import { convertAmount, type Account, type FxRate } from '@manaclaude/shared';
import type { Debt } from '../../../data/debts';
import { dueText, rateText, toPayText } from '../debtText';
import { monthsText, payoffMonth, planPayoff, sortDebts } from '../payoff';

/** All data is invented. */
const today = '2026-11-05';
const debt = (
  id: string,
  { balance = 100_000, currency = 'USD', type = 'credit_card' }: Partial<Account> = {},
  {
    rate = 24,
    minimum = 3_000 as number | null,
  }: { rate?: number | null; minimum?: number | null },
  terms: Debt['terms'] = {},
): Debt => ({
  account: { id, name: id, balance, currency, type } as Account,
  terms,
  facts: { due: '2026-11-20', dueDay: 20, minimum, rate, statement: null },
  due: null,
  toPay: null,
  bill: null,
});
const rates = [
  { id: 'r', base: 'USD', quote: 'INR', rate: '80', date: today, source: 'manual' },
] as unknown as FxRate[];
const toUsd = (amount: number, from: string) => convertAmount(amount, from, 'USD', rates);

describe('what a payoff plan can use', () => {
  it('leaves out cards paid in full, paid off, and those it knows too little about', () => {
    const lists = sortDebts(
      [
        debt('card', {}, {}),
        debt('full', {}, {}, { paidInFull: true }),
        debt('nothing', { balance: 0 }, {}),
        debt('credit', { balance: -500 }, {}),
        debt('norate', {}, { rate: null }),
        debt('nominimum', {}, { minimum: null }),
        debt('rupees', { balance: 8_000_000, currency: 'INR' }, { rate: 10, minimum: 80_000 }),
        debt('francs', { currency: 'CHF' }, {}),
      ],
      toUsd,
    );
    expect(lists.planned).toEqual([
      { id: 'card', balance: 100_000, rate: 24, minimum: 3_000 },
      { id: 'rupees', balance: 100_000, rate: 10, minimum: 1_000 },
    ]);
    const ids = (list: Debt[]) => list.map((d) => d.account.id);
    expect(ids(lists.inFull)).toEqual(['full']);
    expect(ids(lists.unknown)).toEqual(['norate', 'nominimum']);
    expect(ids(lists.noRate)).toEqual(['francs']);
  });
});

describe('the plan', () => {
  const list = [
    { id: 'dear', balance: 300_000, rate: 28, minimum: 9_000 },
    { id: 'small', balance: 40_000, rate: 6, minimum: 2_000 },
  ];

  it('is done sooner and costs less with some money on top', () => {
    const plain = planPayoff(list, { extra: 0, order: 'rate' }, today);
    const more = planPayoff(list, { extra: 20_000, order: 'rate' }, today);
    expect(more.plan.months!).toBeLessThan(plain.plan.months!);
    expect(more.plan.interest).toBeLessThan(plain.plan.interest);
    // The minimums are the same either way.
    expect(more.least).toEqual(plain.least);
    expect(more.orderCosts).toBe(0);
  });

  it('says what starting with the smallest costs, and in which order they go', () => {
    const smallest = planPayoff(list, { extra: 20_000, order: 'balance' }, today);
    const dearest = planPayoff(list, { extra: 20_000, order: 'rate' }, today);
    expect(smallest.orderCosts).toBe(smallest.plan.interest - dearest.plan.interest);
    expect(smallest.orderCosts).toBeGreaterThan(0);
    expect(smallest.steps.map((s) => s.id)).toEqual(['small', 'dear']);
    expect(smallest.steps[0]!.month).toBe('2026-12');
  });

  it('puts one that never ends last, without a month', () => {
    const { plan, steps } = planPayoff(
      [
        { id: 'never', balance: 500_000, rate: 36, minimum: 1_000 },
        { id: 'soon', balance: 5_000, rate: 0, minimum: 5_000 },
      ],
      { extra: 0, order: 'rate' },
      today,
    );
    expect(plan.months).toBeNull();
    expect(steps).toEqual([
      { id: 'soon', month: '2026-11' },
      { id: 'never', month: null },
    ]);
  });
});

it('words months and dates', () => {
  expect([1, 11, 12, 13, 25, 36].map(monthsText)).toEqual([
    '1 month',
    '11 months',
    '1 year',
    '1 year 1 month',
    '2 years 1 month',
    '3 years',
  ]);
  expect(payoffMonth(1, today)).toBe('2026-11');
  expect(payoffMonth(14, today)).toBe('2027-12');
  expect([24.99, 24, 6.125].map(rateText)).toEqual(['24.99%', '24%', '6.13%']);
});

it('says how a due date stands and what it takes', () => {
  const open = (
    due: Partial<NonNullable<Debt['due']>>,
    terms: Debt['terms'] = {},
    account: Partial<Account> = {},
  ) => ({
    ...debt('card', account, {}, terms),
    due: {
      date: '2026-11-20',
      state: 'coming' as const,
      paid: 0,
      least: 3_500,
      statementLeft: 98_215,
      ...due,
    },
  });
  expect(dueText(open({}), today)).toBe('Nov 20');
  expect(dueText(open({ state: 'paid' }), today)).toBe('Nov 20, paid');
  expect(dueText(open({ date: '2026-11-02', state: 'late' }), today)).toBe('Nov 2, no payment yet');
  expect(dueText(debt('card', {}, {}), today)).toBe('Nov 20');

  expect(toPayText(open({}))).toBe('At least $35.00, or $982.15 to pay no interest.');
  expect(toPayText(open({ statementLeft: null }))).toBe('At least $35.00.');
  expect(toPayText(open({ least: null }))).toBe('$982.15 pays the whole statement.');
  expect(toPayText(open({}, { paidInFull: true }))).toBe(
    '$982.15 pays the whole statement, so there is no interest.',
  );
  expect(toPayText(open({ statementLeft: null }, { paidInFull: true }))).toBe(
    'Pay the whole statement and there is no interest.',
  );
  expect(toPayText(open({ statementLeft: null }, {}, { type: 'loan' }))).toBe('$35.00 this month.');
});
