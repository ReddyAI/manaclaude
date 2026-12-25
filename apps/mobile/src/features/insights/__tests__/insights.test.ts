import {
  DEFAULT_MONEY_POLICIES,
  type Account,
  type Pass,
  type RecurringItem,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { buildLookups } from '../../../data/selectors';
import { txn } from '../../reports/__tests__/txn';
import { buildInsights, type InsightInput } from '../insights';

const sample = createSampleData();
const account = (id: string, patch: Partial<Account> = {}): Account => ({
  ...sample.accounts.find((a) => a.id === 'acc_checking')!,
  id,
  name: id,
  balance: 300_000,
  currency: 'USD',
  ...patch,
});
const item = (id: string, patch: Partial<RecurringItem>): RecurringItem => ({
  ...sample.recurring.find((r) => r.id === 'rec_netflix')!,
  id,
  name: id,
  accountId: 'main',
  currency: 'USD',
  status: 'active',
  frequency: 'monthly',
  priceHistory: [],
  ...patch,
});

/** An empty file with one checking account, and what the test adds. */
function told(
  today: string,
  data: Partial<InsightInput['data']> = {},
  more: Partial<InsightInput> = {},
) {
  const all = {
    ...sample,
    accounts: [account('main')],
    transactions: [],
    recurring: [],
    budgets: [],
    goals: [],
    balanceHistory: [],
    ...data,
  };
  return buildInsights({
    data: all,
    worth: all,
    lookups: buildLookups(all, DEFAULT_MONEY_POLICIES),
    lowBalances: undefined,
    billingNotes: undefined,
    debtTerms: undefined,
    today,
    currency: 'USD',
    passes: null,
    pricesInAlerts: false,
    ...more,
  });
}
const titles = (list: { title: string }[]) => list.map((i) => i.title);

describe('balances', () => {
  it('names an account that is overdrawn, and one under the amount you set', () => {
    const accounts = [
      account('main', { balance: -4_210 }),
      account('second', { balance: 15_000 }),
      account('third', { balance: 15_000 }),
      account('card', { type: 'credit_card', balance: 1_000 }),
    ];
    const list = told(
      '2026-11-05',
      { accounts },
      { lowBalances: { second: 20_000, third: 10_000, card: 90_000 } },
    );
    expect(list.map((i) => [i.title, i.body, i.urgent])).toEqual([
      ['main is overdrawn', 'By $42.10. Many banks charge a fee for it.', true],
      ['second is down to $150', 'You asked to be told under $200.', true],
    ]);
    expect(list[0]!.href).toBe('/accounts/main');
  });

  it('says it again next month, and not twice in one', () => {
    const accounts = [account('main', { balance: -100 })];
    const ids = ['2026-11-05', '2026-11-29', '2026-12-05'].map((d) => told(d, { accounts })[0]!.id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });
});

describe('bills before payday', () => {
  const pay = item('pay', { kind: 'income', expectedAmount: 200_000, nextDueDate: '2026-11-20' });
  const rent = item('rent', { kind: 'bill', expectedAmount: -140_000, nextDueDate: '2026-11-12' });
  const power = item('power', { kind: 'bill', expectedAmount: -9_000, nextDueDate: '2026-11-18' });
  const later = item('later', { kind: 'bill', expectedAmount: -90_000, nextDueDate: '2026-11-25' });

  it('adds up what is due before you are paid', () => {
    const accounts = [account('main', { balance: 145_000 })];
    const list = told('2026-11-10', { accounts, recurring: [pay, rent, power, later] });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      title: 'main may not cover your bills',
      body: '$1,490 is due before you are paid on Nov 20, and it holds $1,450.',
      urgent: true,
      href: '/recurring',
    });
  });

  it('is quiet when the balance covers them, or when another account pays', () => {
    const recurring = [pay, rent, power, later];
    expect(
      told('2026-11-10', { accounts: [account('main', { balance: 149_000 })], recurring }),
    ).toEqual([]);
    const accounts = [account('main', { balance: 1_000 }), account('other', { balance: 900_000 })];
    expect(
      told('2026-11-10', {
        accounts,
        recurring: recurring.map((r) => ({ ...r, accountId: 'other' })),
      }),
    ).toEqual([]);
  });

  it('looks two weeks ahead when no payday is known', () => {
    const accounts = [account('main', { balance: 100_000 })];
    const [first] = told('2026-11-10', { accounts, recurring: [rent, power, later] });
    expect(first!.body).toBe('$1,490 is due in the next 14 days, and it holds $1,000.');
  });
});

describe('cards and loans', () => {
  const card = account('card', {
    name: 'Blue Card',
    type: 'credit_card',
    balance: 40_000,
    nextPaymentDue: '2026-11-09',
    minimumPayment: 2_500,
  });
  const pay = (date: string, amount: number) =>
    txn({ accountId: 'card', date, amount, categoryId: 'cat_card_payment' });
  const say = (
    today: string,
    more: Partial<InsightInput> = {},
    paid = [pay('2026-10-07', 9_000)],
  ) =>
    told(
      today,
      {
        accounts: [card],
        transactions: paid,
        balanceHistory: [
          { accountId: 'card', date: '2026-10-01', balance: 50_000, currency: 'USD' },
        ] as InsightInput['data']['balanceHistory'],
      },
      more,
    ).filter((i) => i.id.startsWith('due:'));

  it('come up five days before they are due, and are pressing from two days before', () => {
    expect(say('2026-11-03')).toEqual([]);
    expect(say('2026-11-04')).toMatchObject([
      {
        title: 'Blue Card is due on Nov 9',
        body: 'At least $25.00.',
        urgent: false,
        href: '/accounts/card',
      },
    ]);
    expect(say('2026-11-07')[0]!.urgent).toBe(true);
    expect(titles(say('2026-11-08'))).toEqual(['Blue Card is due tomorrow']);
    expect(titles(say('2026-11-09'))).toEqual(['Blue Card is due today']);
  });

  it('are quiet once paid, and when they are paid automatically', () => {
    const paid = [pay('2026-10-07', 9_000), pay('2026-11-05', 9_000)];
    expect(say('2026-11-06', {}, paid)).toEqual([]);
    expect(say('2026-11-06', { debtTerms: { card: { autopay: true } } })).toEqual([]);
  });

  it('are told about when the day went by without a payment, automatic or not', () => {
    const debtTerms = { card: { autopay: true } };
    expect(say('2026-11-11', { debtTerms })).toMatchObject([
      {
        id: 'due:card:2026-11-09:late',
        title: 'Blue Card was due on Nov 9',
        body: 'No payment has shown up here. If you did pay, check that it went through.',
        urgent: true,
      },
    ]);
    expect(say('2026-11-18', { debtTerms })).toEqual([]);
  });
});

describe('a trial or plan that ends', () => {
  const trial = item('trial', { nextDueDate: '2026-11-20', expectedAmount: -1_299 });
  const ends = (endsOn: string) => ({ billingNotes: { trial: { endsOn } } });

  it('comes up a week before, and is pressing from three days before', () => {
    const recurring = [trial];
    expect(titles(told('2026-11-10', { recurring }, ends('2026-11-18')))).toEqual([]);
    expect(told('2026-11-10', { recurring }, ends('2026-11-17'))).toEqual([
      expect.objectContaining({
        id: 'ends:trial:2026-11-17',
        title: 'trial ends on Nov 17',
        body: "Cancel before then if you don't want to pay $12.99 for more.",
        urgent: false,
        href: '/recurring/trial',
      }),
    ]);
    expect(told('2026-11-14', { recurring }, ends('2026-11-17'))[0]).toMatchObject({
      urgent: true,
    });
    expect(titles(told('2026-11-16', { recurring }, ends('2026-11-17')))).toEqual([
      'trial ends tomorrow',
    ]);
  });

  it('is gone once it has ended or you cancelled it', () => {
    expect(told('2026-11-18', { recurring: [trial] }, ends('2026-11-17'))).toEqual([]);
    const recurring = [{ ...trial, status: 'cancelled' as const }];
    expect(told('2026-11-16', { recurring }, ends('2026-11-17'))).toEqual([]);
  });
});

describe('gift cards and passes', () => {
  const pass = (id: string, patch: Partial<Pass>): Pass => ({
    id,
    kind: 'gift_card',
    name: id,
    merchant: null,
    currency: 'USD',
    startingBalance: 5_000,
    entries: [],
    code: null,
    codeFormat: 'none',
    expiresOn: null,
    notes: null,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...patch,
  });

  it('brings up what runs out within 30 days and still has something on it', () => {
    const list = told(
      '2026-11-05',
      {},
      {
        passes: [
          pass('Books', {
            expiresOn: '2026-11-25',
            entries: [{ id: 'e', date: '2026-10-01', amount: -1_550, note: null }],
          }),
          pass('Museum', {
            kind: 'ticket',
            startingBalance: null,
            currency: null,
            expiresOn: '2026-11-06',
          }),
          pass('Empty', { expiresOn: '2026-11-10', startingBalance: 0 }),
          pass('Later', { expiresOn: '2026-12-25' }),
          pass('Gone', { expiresOn: '2026-11-01' }),
          pass('Archived', { expiresOn: '2026-11-10', archived: true }),
          pass('Forever', {}),
        ],
      },
    );
    expect(list.map((i) => [i.title, i.body, i.urgent])).toEqual([
      ['Museum runs out tomorrow', 'Use it before then.', true],
      ['Books runs out on Nov 25', '$34.50 is left on it.', false],
    ]);
    expect(list[1]!.href).toBe('/passes/Books');
  });
});

describe('prices', () => {
  const up = item('Films', {
    kind: 'subscription',
    expectedAmount: -1_799,
    nextDueDate: '2026-11-28',
    priceHistory: [
      { date: '2026-01-28', amount: -1_549 },
      { date: '2026-10-28', amount: -1_799 },
    ],
  });

  it('says what it was and what it adds up to in a year', () => {
    const [first] = told('2026-11-05', { recurring: [up] });
    expect(first).toMatchObject({
      title: 'Films went up to $17.99',
      body: 'It was $15.49. That is $30 more a year.',
    });
  });

  it('leaves it to the alerts when the backend raises them, and stops after a while', () => {
    expect(told('2026-11-05', { recurring: [up] }, { pricesInAlerts: true })).toEqual([]);
    expect(titles(told('2027-01-10', { recurring: [up] }))).toEqual([]);
  });
});

describe('spending', () => {
  /** Three quiet months, with the paycheck that ends each of them. */
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].flatMap((m) => [
    txn({ date: `${m}-10`, amount: -20_000, categoryId: 'cat_dining' }),
    txn({ date: `${m}-15`, amount: -80_000, categoryId: 'cat_groceries' }),
    txn({ date: `${m}-28`, amount: 200_000, categoryId: 'cat_paycheck' }),
  ]);

  it('points at a category that already came to more than a usual month', () => {
    const list = told('2026-11-20', {
      transactions: [
        ...months,
        txn({ date: '2026-11-08', amount: -31_000, categoryId: 'cat_dining' }),
        txn({ date: '2026-11-09', amount: -81_000, categoryId: 'cat_groceries' }),
      ],
    });
    expect(list.map((i) => [i.title, i.body])).toEqual([
      ['Restaurants: more than usual', '$310 so far this month. A usual month is $200.'],
    ]);
    expect(list[0]!.href).toBe('/reports/category?id=cat_dining&side=spending&month=2026-11');
  });

  it('sums up the month before in the first week of the next', () => {
    const early = told('2026-11-03', { transactions: months });
    expect(early.map((i) => [i.title, i.body])).toEqual([
      ['October came to $1,000', 'About what a month usually costs you.'],
      ["You kept 50% of October's income", '$2,000 came in and $1,000 went out.'],
    ]);
    expect(told('2026-11-09', { transactions: months })).toEqual([]);
  });

  it('says when checking holds months of spending', () => {
    const list = told('2026-11-09', {
      accounts: [
        account('main', { balance: 1_250_000 }),
        account('saved', { type: 'savings', balance: 9_000_000 }),
      ],
      transactions: months,
    });
    expect(titles(list)).toEqual(['main holds 12 months of spending']);
  });
});

describe('budgets', () => {
  const budget = (amount: number) => ({
    ...sample.budgets[0]!,
    categoryId: 'cat_groceries',
    month: '2026-11',
    amount,
    currency: 'USD',
    rollover: false,
    flexType: 'flexible' as const,
  });
  const bought = (...days: number[]) =>
    days.map((d) =>
      txn({
        date: `2026-11-${String(d).padStart(2, '0')}`,
        amount: -10_000,
        categoryId: 'cat_groceries',
      }),
    );

  it('warns while there is still time to slow down', () => {
    const list = told('2026-11-10', { budgets: [budget(40_000)], transactions: bought(2, 5, 9) });
    expect(list.map((i) => [i.title, i.body])).toEqual([
      ['Groceries is on course to go $500 over', '$100 is left for 21 days.'],
    ]);
  });

  it('is quiet after one big purchase, early in the month and at its end', () => {
    const budgets = [budget(40_000)];
    expect(told('2026-11-10', { budgets, transactions: bought(2, 5) })).toEqual([]);
    expect(told('2026-11-04', { budgets, transactions: bought(2, 3, 4) })).toEqual([]);
    expect(told('2026-11-29', { budgets, transactions: bought(2, 5, 9) })).toEqual([]);
  });
});

describe('net worth and goals', () => {
  const history = (values: [string, number][]) =>
    values.map(([date, balance]) => ({ accountId: 'main', date, balance, currency: 'USD' }));

  it('marks a round number the first time it is passed', () => {
    const list = told('2026-11-10', {
      accounts: [account('main', { balance: 1_040_000 })],
      balanceHistory: history([
        ['2026-09-01', 900_000],
        ['2026-10-05', 960_000],
        ['2026-11-01', 1_010_000],
      ]),
    });
    expect(list.map((i) => [i.title, i.body])).toEqual([
      ['Your net worth passed $10,000', '$10,400 now, $800 more than 30 days ago.'],
    ]);
  });

  it('says nothing when it was there before, or when there is no history to tell', () => {
    const accounts = [account('main', { balance: 1_040_000 })];
    expect(
      told('2026-11-10', {
        accounts,
        balanceHistory: history([
          ['2026-05-01', 1_100_000],
          ['2026-10-05', 960_000],
        ]),
      }),
    ).toEqual([]);
    expect(told('2026-11-10', { accounts })).toEqual([]);
  });

  it('counts in lakhs for rupees', () => {
    const list = told(
      '2026-11-10',
      {
        accounts: [account('main', { currency: 'INR', balance: 25_500_000 })],
        balanceHistory: history([['2026-10-01', 24_000_000]]).map((h) => ({
          ...h,
          currency: 'INR',
        })),
      },
      { currency: 'INR' },
    );
    expect(titles(list)).toEqual(['Your net worth passed ₹2,50,000']);
  });

  it('celebrates a goal once it is reached', () => {
    const goal = {
      ...sample.goals[0]!,
      id: 'g',
      name: 'Trip',
      kind: 'savings' as const,
      accountIds: ['main'],
      targetAmount: 250_000,
      currency: 'USD',
    };
    expect(titles(told('2026-11-10', { goals: [goal] }))).toEqual(['You reached your goal: Trip']);
    expect(told('2026-11-10', { goals: [{ ...goal, targetAmount: 350_000 }] })).toEqual([]);
  });
});
