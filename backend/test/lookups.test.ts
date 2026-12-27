import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildTreatmentContext,
  formatMoney,
  NO_SHARING,
  shareLines,
  summarizeSpending,
  type Account,
  type Order,
  type Pass,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { FOUND_MAX, lookUp, LOOKUPS, lookupSchema, openBooks, rangeText } from '../src/ai/lookups';
import { insertStatement } from '../src/db/table';
import {
  balanceSnapshotsTable,
  budgetsTable,
  goalsTable,
  ordersTable,
  passesTable,
  receiptsTable,
  recurringTable,
  tagsTable,
} from '../src/db/tables';
import { loadDatasetIntoDb } from '../src/services/seed';
import { getSettings, updateSettings } from '../src/services/settings';
import { splitTransaction } from '../src/services/splits';
import { addAccount, addRate, addTxn, db, freshDb, spending } from './helpers';

/** What the AI can look up. Invented data only. */

beforeEach(freshDb);

const TODAY = '2026-11-05';

async function look(q: Record<string, unknown>) {
  const books = await openBooks(db, await getSettings(db), TODAY);
  const { label, found, filter } = await lookUp(books, lookupSchema.parse(q));
  return { label, lines: found.split('\n'), found, filter };
}

const purchase = (a: Account, date: string, rawName: string, amount: number, rest = {}) =>
  addTxn(a, { date, rawName, name: rawName, amount, ...rest });

describe('transactions', () => {
  let card: Account;
  let bank: Account;
  beforeEach(async () => {
    card = await addAccount({ type: 'credit_card', name: 'Blue card' });
    bank = await addAccount({ type: 'checking', name: 'Main bank' });
    await purchase(card, '2026-01-14', 'Costco', -21_050, { categoryId: 'cat_groceries' });
    await purchase(card, '2026-06-02', 'Costco Gas', -4_200, { categoryId: 'cat_gas' });
    await purchase(card, '2026-10-30', 'Costco', -9_975, {
      categoryId: 'cat_groceries',
      notes: 'party snacks',
    });
    await purchase(card, '2026-11-01', 'Corner Market', -1_300, { categoryId: 'cat_groceries' });
    await purchase(bank, '2026-11-02', 'Payment to card', -31_000, { kind: 'card_payment' });
    await purchase(bank, '2026-11-03', 'Paycheck', 250_000, { categoryId: 'cat_paycheck' });
  });

  it('finds words anywhere the app would, adds them up and says where they are in the list', async () => {
    const costco = await look({
      kind: 'transactions',
      text: 'costco',
      from: '2026-01',
      to: '2026-12',
    });
    expect(costco.label).toBe('Transactions with "costco", 2026');
    expect(costco.lines).toEqual([
      '3 found. Spending $352.25, income $0.00.',
      'Each is: date | name | amount, minus is money out | category | account. Newest first:',
      '2026-10-30 | Costco | -$99.75 | Groceries | Blue card | note: party snacks',
      '2026-06-02 | Costco Gas | -$42.00 | Gas | Blue card',
      '2026-01-14 | Costco | -$210.50 | Groceries | Blue card',
    ]);
    expect(costco.filter).toEqual({ text: 'costco', from: '2026-01-01', to: '2026-12-31' });

    // The words can be in different places: here the name, the category, the note and the account.
    for (const text of ['costco groceries', 'snacks', 'blue costco party'])
      expect((await look({ kind: 'transactions', text })).found).toContain('2026-10-30 | Costco');
    expect((await look({ kind: 'transactions', text: 'costco paycheck' })).found).toBe(
      'None found.',
    );
    // They are words, not patterns.
    expect((await look({ kind: 'transactions', text: '%' })).found).toBe('None found.');
  });

  it('says why a payment is not counted, and narrows to spending or income', async () => {
    const all = await look({ kind: 'transactions', from: '2026-11-01' });
    expect(all.label).toBe('Transactions, since Nov 1, 2026');
    expect(all.lines).toEqual([
      '3 found. Spending $13.00, income $2,500.00.',
      expect.stringContaining('Newest first:'),
      '2026-11-03 | Paycheck | $2,500.00 | Paycheck | Main bank',
      '2026-11-02 | Payment to card | -$310.00 | not counted: a card payment | Main bank',
      '2026-11-01 | Corner Market | -$13.00 | Groceries | Blue card',
    ]);
    const out = await look({ kind: 'transactions', only: 'spending', order: 'largest' });
    expect(out.label).toBe('Purchases, since Aug 8, 2026, largest first');
    expect(out.lines.slice(2).map((l) => l.split(' | ')[2])).toEqual(['-$99.75', '-$13.00']);
    expect(out.filter).toMatchObject({ direction: 'out' });
    const income = await look({ kind: 'transactions', only: 'income', order: 'oldest' });
    expect(income.found).toContain('Oldest first:\n2026-11-03 | Paycheck');
    expect(income.found).not.toContain('Costco');
  });

  it('goes by names, and lists the names when there is none like it', async () => {
    await purchase(card, '2026-11-04', 'Mystery', -500);
    const byName = await look({ kind: 'transactions', account: 'blue', category: 'groceries' });
    expect(byName.label).toBe('Transactions in groceries on blue, all dates');
    expect(byName.lines[0]).toBe('3 found. Spending $323.25, income $0.00.');
    expect(byName.filter).toEqual({ categoryIds: ['cat_groceries'], accountIds: [card.id] });
    // A group stands for every category in it.
    const food = await look({ kind: 'transactions', category: 'food' });
    expect(food.filter!.categoryIds).toContain('cat_groceries');
    expect(food.filter!.categoryIds!.length).toBeGreaterThan(1);
    expect((await look({ kind: 'transactions', category: 'uncategorized' })).found).toContain(
      'Mystery | -$5.00 | No category',
    );
    const wrong = await look({ kind: 'transactions', account: 'Red card' });
    expect(wrong.found).toBe(
      'There is no account called "Red card". Accounts: Blue card, Main bank.',
    );
    expect(wrong.filter).toBeUndefined();
    expect((await look({ kind: 'spending', category: 'Yachts' })).found).toMatch(
      /^There is no category called "Yachts"\. Categories: .*Groceries/,
    );
    expect((await look({ kind: 'transactions', tag: 'nope' })).found).toMatch(
      /^There is no tag called "nope"\./,
    );
  });

  it('counts a purchase split into parts once, and lists its parts', async () => {
    const whole = await purchase(card, '2026-11-04', 'Big Store', -10_000);
    await splitTransaction(db, {
      parentTransactionId: whole.id,
      idempotencyKey: 'split_1',
      lines: [
        { amount: -6_000, categoryId: 'cat_groceries' },
        { amount: -4_000, categoryId: 'cat_household' },
      ],
    });
    const found = await look({ kind: 'transactions', text: 'big store' });
    expect(found.lines[0]).toBe('1 found. Spending $100.00, income $0.00.');
    expect(found.lines.slice(2)).toHaveLength(2);
  });

  it('shows the amount abroad, and says when a rate is missing', async () => {
    const india = await addAccount({ type: 'checking', currency: 'INR', name: 'India bank' });
    await purchase(india, '2026-11-04', 'Chai Point', -8_500);
    await purchase(card, '2026-11-04', 'Abroad', -1_100, {
      originalAmount: -1_000,
      originalCurrency: 'EUR',
    });
    expect((await look({ kind: 'transactions', text: 'chai' })).lines).toEqual([
      '1 found. Spending $0.00, income $0.00.',
      '1 more could not be added up, because an exchange rate is missing.',
      expect.any(String),
      '2026-11-04 | Chai Point | -₹85.00 | No category | India bank',
    ]);
    await addRate('2026-11-04', 'INR', 85);
    expect((await look({ kind: 'transactions', text: 'chai' })).lines[0]).toBe(
      '1 found. Spending $1.00, income $0.00.',
    );
    expect((await look({ kind: 'transactions', text: 'abroad' })).found).toContain(
      '-$11.00 (-€10.00)',
    );
  });

  it('shows 40 at most, adds up all of them and never cuts a line in half', async () => {
    for (let i = 0; i < 45; i += 1)
      await purchase(card, '2026-11-04', `Kiosk ${i}`, -100, { notes: 'n'.repeat(300) });
    const kiosk = await look({ kind: 'transactions', text: 'kiosk' });
    expect(kiosk.lines[0]).toBe('45 found. Spending $45.00, income $0.00.');
    expect(kiosk.found.length).toBeLessThanOrEqual(FOUND_MAX);
    expect(kiosk.lines.at(-1)).toBe('(the rest is left out)');
    for (const line of kiosk.lines.slice(2, -1)) expect(line).toMatch(/note: n{120}$/);
  });
});

describe('spending', () => {
  it('groups the same way the app adds up, in every grouping', async () => {
    const data = createSampleData({ today: TODAY, now: new Date(`${TODAY}T12:00:00Z`) });
    await loadDatasetIntoDb(db, data);
    const range = { from: '2026-08-01', to: '2026-10-31' };
    const expected = summarizeSpending(
      data.transactions,
      buildTreatmentContext(data.settings.moneyPolicies, data.categories, data.transferLinks),
      { ...range, currency: 'USD', rates: data.fxRates },
    );
    const money = (n: number) => formatMoney(n, 'USD');
    expect((await spending(range.from, range.to)).spending).toBe(expected.spending);

    const byCategory = await look({ kind: 'spending', ...range });
    expect(byCategory.label).toBe('Spending by category, Aug 1 to Oct 31, 2026');
    expect(byCategory.lines[0]).toBe(
      `Spending ${money(expected.spending)}, income ${money(expected.income)}, so ${money(expected.net)} was kept.`,
    );
    for (const [id, amount] of Object.entries(expected.byCategory)) {
      const name = data.categories.find((c) => c.id === id)?.name ?? 'No category';
      expect(byCategory.found).toContain(`\n${name}: ${money(amount)} in `);
    }
    expect(byCategory.filter).toEqual(range);

    const byMonth = await look({ kind: 'spending', by: 'month', ...range });
    expect(byMonth.lines.slice(1).map((l) => l.slice(0, 7))).toEqual([
      '2026-08',
      '2026-09',
      '2026-10',
    ]);
    const october = await spending('2026-10-01', '2026-10-31');
    expect(byMonth.lines[3]).toBe(
      `2026-10: spending ${money(october.spending)}, income ${money(october.income)}`,
    );

    for (const by of ['shop', 'account', 'tag'] as const) {
      const { label, lines } = await look({ kind: 'spending', by, ...range });
      expect(label).toBe(`Spending by ${by}, Aug 1 to Oct 31, 2026`);
      expect(lines[0]).toBe(byCategory.lines[0]);
      expect(lines.length).toBeGreaterThan(2);
    }
  });

  it('is for this month when no dates are asked for, and the right way round when they are not', async () => {
    const card = await addAccount({ type: 'credit_card' });
    await purchase(card, '2026-10-31', 'Before', -1_000);
    await purchase(card, '2026-11-01', 'Now', -2_000);
    const now = await look({ kind: 'spending', by: 'shop' });
    expect(now.label).toBe('Spending by shop, Nov 1 to Nov 5, 2026');
    expect(now.lines).toEqual([
      'Spending $20.00, income $0.00, so $20.00 more went out than came in.',
      'Now: $20.00 in 1',
    ]);
    const turned = await look({ kind: 'spending', from: '2026-11-30', to: '2026-10-01' });
    expect(turned.lines[0]).toContain('Spending $30.00');
  });
});

it('reads budgets with what was carried over', async () => {
  const card = await addAccount({ type: 'credit_card' });
  for (const month of ['2026-10', '2026-11'])
    await insertStatement(db, budgetsTable, {
      id: `b_${month}`,
      month,
      categoryId: 'cat_groceries',
      amount: 30_000,
      currency: 'USD',
      rollover: true,
      flexType: 'flexible',
    }).run();
  await purchase(card, '2026-10-10', 'Market', -25_000, { categoryId: 'cat_groceries' });
  await purchase(card, '2026-11-02', 'Market', -4_000, { categoryId: 'cat_groceries' });
  await purchase(card, '2026-11-03', 'Cinema', -1_500, { categoryId: 'cat_entertainment' });
  const now = await look({ kind: 'budgets' });
  expect(now.label).toBe('Budgets for November 2026');
  expect(now.lines).toEqual([
    'All budgets: planned $300.00, spent $40.00. Spent where there is no budget: $15.00.',
    'Groceries: planned $300.00, carried over $50.00, spent $40.00, $310.00 left',
  ]);
  expect((await look({ kind: 'budgets', from: '2026-10' })).lines[1]).toBe(
    'Groceries: planned $300.00, spent $250.00, $50.00 left',
  );
  expect((await look({ kind: 'budgets', from: '2026-03' })).found).toBe(
    'No budgets are set for that month.',
  );
});

describe('bills', () => {
  const bill = (id: string, rest: Record<string, unknown>) =>
    insertStatement(db, recurringTable, {
      id,
      name: id,
      merchantId: null,
      categoryId: null,
      accountId: null,
      kind: 'subscription',
      frequency: 'monthly',
      expectedAmount: -1_599,
      currency: 'USD',
      isVariable: false,
      lastDate: '2026-10-10',
      nextDueDate: '2026-11-10',
      status: 'active',
      decision: null,
      priceHistory: [],
      detectedBy: 'rule',
      aiConfidence: null,
      ...rest,
    }).run();

  it('has what is due, when, and what it used to cost', async () => {
    await bill('Film Club', {
      decision: 'cancel',
      priceHistory: [
        { date: '2026-07-10', amount: -1_199 },
        { date: '2026-08-10', amount: -1_399 },
        { date: '2026-09-10', amount: -1_599 },
        { date: '2026-10-10', amount: -1_599 },
      ],
    });
    await bill('Power', {
      kind: 'bill',
      isVariable: true,
      expectedAmount: -8_000,
      nextDueDate: '2026-11-20',
    });
    await bill('Salary', { kind: 'income', expectedAmount: 300_000, nextDueDate: '2026-11-15' });
    await bill('Old Gym', { status: 'cancelled', nextDueDate: null });
    const { lines, label } = await look({ kind: 'bills' });
    expect(label).toBe('Bills, subscriptions and regular income');
    expect(lines).toEqual([
      'In the next 30 days (USD): bills and subscriptions $95.99, income $3,000.00. Due before the next income on 2026-11-15: $15.99. Active subscriptions cost $191.88 a year.',
      expect.stringMatching(/^Each is: name/),
      'Film Club | subscription | $15.99 monthly | next 2026-11-10 | last 2026-10-10 | was $13.99 until 2026-08-10 | was $11.99 until 2026-07-10 | they want to cancel it',
      'Salary | income | $3,000.00 monthly | next 2026-11-15 | last 2026-10-10',
      'Power | bill | about $80.00 monthly | next 2026-11-20 | last 2026-10-10',
      'Old Gym | subscription | $15.99 monthly | cancelled | last 2026-10-10',
    ]);
  });

  it('has their own part of a bill that is shared', async () => {
    const bank = await addAccount({ type: 'checking', name: 'Main bank' });
    await insertStatement(db, tagsTable, { id: 'tag_person_ana', name: 'Ana', color: 'c1' }).run();
    await updateSettings(db, {
      sharing: {
        ...NO_SHARING,
        rules: [
          {
            id: 'rule_rent',
            on: 'shop',
            match: 'Rent',
            split: { mine: 1, others: [{ person: 'tag_person_ana', weight: 1 }] },
            since: '2026-01-01',
          },
        ],
      },
    });
    await bill('Rent', { kind: 'bill', expectedAmount: -180_000, accountId: bank.id });
    const { lines } = await look({ kind: 'bills' });
    expect(lines[0]).toContain('bills and subscriptions $900.00');
    expect(lines[2]).toBe(
      'Rent | bill | $1,800.00 monthly | their own part $900.00 | next 2026-11-10 | last 2026-10-10 | Main bank',
    );
  });
});

it('says what is left to spend this month', async () => {
  const card = await addAccount({ type: 'credit_card' });
  await purchase(card, '2026-11-02', 'Market', -4_000, { categoryId: 'cat_groceries' });
  expect((await look({ kind: 'plan' })).found).toContain('No income is known for this month');
  await insertStatement(db, recurringTable, {
    id: 'salary',
    name: 'Salary',
    merchantId: null,
    categoryId: null,
    accountId: null,
    kind: 'income',
    frequency: 'monthly',
    expectedAmount: 100_000,
    currency: 'USD',
    isVariable: false,
    lastDate: '2026-10-15',
    nextDueDate: '2026-11-15',
    status: 'active',
    decision: null,
    priceHistory: [],
    detectedBy: 'user',
    aiConfidence: null,
  }).run();
  const { label, found } = await look({ kind: 'plan' });
  expect(label).toBe('Spending plan for November 2026');
  expect(found).toContain('$0.00 came in so far, $1,000.00 of pay still to come');
  expect(found).toContain('Savings: not set');
  expect(found).toContain('Spent so far outside bills: $40.00');
  expect(found).toContain('leaves $1,000.00 to spend this month, and $960.00 of it is left');
});

it('has net worth by kind and for each month, with the last balance known by then', async () => {
  const bank = await addAccount({ type: 'checking', balance: 500_000 });
  const loan = await addAccount({ type: 'loan', balance: 120_000 });
  await addAccount({ type: 'vehicle', balance: 900_000, includeInNetWorth: false });
  for (const [account, date, balance] of [
    [bank, '2026-08-03', 300_000],
    [bank, '2026-08-28', 350_000],
    [loan, '2026-09-15', 150_000],
    [bank, '2026-10-20', 480_000],
  ] as const)
    await insertStatement(db, balanceSnapshotsTable, {
      accountId: account.id,
      date,
      balance,
      currency: 'USD',
    }).run();
  const year = await look({ kind: 'net_worth' });
  expect(year.label).toBe('Net worth, last 12 months');
  expect(year.lines).toEqual([
    'Net worth now: $3,800.00. checking $5,000.00, owed on loan $1,200.00.',
    'At the end of each month (this month so far):',
    '2026-08: $3,500.00',
    '2026-09: $2,000.00',
    '2026-10: $3,300.00',
    '2026-11: $3,800.00',
  ]);
  const some = await look({ kind: 'net_worth', from: '2026-09', to: '2026-10' });
  expect(some.label).toBe('Net worth, Sep 1 to Oct 31, 2026');
  expect(some.lines.slice(2)).toEqual(['2026-09: $2,000.00', '2026-10: $3,300.00']);
  expect((await look({ kind: 'net_worth', to: '2026-02' })).lines.at(-1)).toBe(
    'There are no earlier balances from that time.',
  );
});

it('counts gift cards in net worth where the setting says so', async () => {
  const bank = await addAccount({ type: 'checking', balance: 500_000 });
  for (const [date, balance] of [
    ['2026-09-28', 350_000],
    ['2026-10-20', 480_000],
  ] as const)
    await insertStatement(db, balanceSnapshotsTable, {
      accountId: bank.id,
      date,
      balance,
      currency: 'USD',
    }).run();
  const card: Pass = {
    id: 'pass_books',
    kind: 'gift_card',
    name: 'Invented bookshop card',
    merchant: null,
    currency: 'USD',
    startingBalance: 10_000,
    entries: [{ id: 'e1', date: '2026-11-02', amount: -2_500, note: null }],
    code: null,
    codeFormat: 'none',
    codeKind: null,
    expiresOn: null,
    notes: null,
    archived: false,
    createdAt: '2026-10-05T09:00:00.000Z',
    updatedAt: '2026-11-02T09:00:00.000Z',
  };
  for (const pass of [
    card,
    { ...card, id: 'pass_francs', currency: 'CHF' },
    { ...card, id: 'pass_old', archived: true },
  ])
    await insertStatement(db, passesTable, pass).run();
  expect((await look({ kind: 'net_worth' })).lines[0]).toBe(
    'Net worth now: $5,000.00. checking $5,000.00.',
  );
  await updateSettings(db, { giftCardsInNetWorth: true });
  expect((await look({ kind: 'net_worth' })).lines).toEqual([
    'Net worth now: $5,075.00. gift cards $75.00, checking $5,000.00.',
    'Some gift cards are left out, because an exchange rate is missing.',
    'At the end of each month (this month so far):',
    '2026-09: $3,500.00',
    '2026-10: $4,900.00',
    '2026-11: $5,075.00',
  ]);
});

it('knows what cards and loans ask for, and whether it is paid', async () => {
  const card = await addAccount({
    type: 'credit_card',
    name: 'Rewards Card',
    balance: 128_433,
    interestRate: '24.99',
    nextPaymentDue: '2026-11-22',
    minimumPayment: 3_500,
    statementBalance: 110_000,
    statementDate: '2026-10-28',
  });
  const store = await addAccount({ type: 'credit_card', name: 'Store Card', balance: 20_000 });
  const loan = await addAccount({ type: 'loan', name: 'Auto Loan', balance: 1_423_690 });
  await addAccount({ type: 'loan', name: 'Old loan', balance: 1, hidden: true });
  await updateSettings(db, {
    debtTerms: {
      [store.id]: { dueDay: 3, minimum: 2_500, autopay: true },
      [loan.id]: { dueDay: 10, minimum: 45_218, interestRate: '5.24' },
    },
  });
  // A payment, a refund that is none, and one long ago on the card whose date has just passed.
  await addTxn(card, { date: '2026-11-02', amount: 1_000, kind: 'card_payment' });
  await addTxn(card, { date: '2026-11-03', amount: 50_000, categoryId: 'cat_shopping' });
  await addTxn(store, { date: '2026-09-30', amount: 2_500, kind: 'card_payment' });
  await insertStatement(db, balanceSnapshotsTable, {
    accountId: store.id,
    date: '2026-10-01',
    balance: 18_000,
    currency: 'USD',
  }).run();
  await addTxn(loan, { date: '2026-11-04', amount: 38_940 });
  const { label, lines } = await look({ kind: 'debts' });
  expect(label).toBe('Credit cards and loans');
  expect(lines[0]).toBe('Owed in all: $15,721.23.');
  expect(lines.slice(1).sort()).toEqual([
    'Auto Loan (loan) | $14,236.90 owed | 5.24% interest a year | at least $452.18 a month | due 2026-11-10, paid $389.40',
    'Rewards Card (credit card) | $1,284.33 owed | 24.99% interest a year | at least $35.00 a month | due 2026-11-22, only $10.00 paid | $1,090.00 of the last statement is still to pay',
    'Store Card (credit card) | $200.00 owed | at least $25.00 a month | was due 2026-11-03, no payment seen | it is paid automatically',
  ]);
});

it('has holdings with cost and gain, and trades with what sales earned', async () => {
  const data = createSampleData({ today: TODAY, now: new Date(`${TODAY}T12:00:00Z`) });
  await loadDatasetIntoDb(db, data);
  const all = await look({ kind: 'investments' });
  expect(all.label).toBe('Investments');
  expect(all.lines[0]).toMatch(/^Worth \$[\d,.]+ in all, gain -?\$[\d,.]+/);
  for (const h of data.holdings) {
    const s = data.securities.find((x) => x.id === h.securityId)!;
    expect(all.found).toContain(`${s.symbol} ${s.name} | ${h.quantity} at ${h.price}`);
  }
  const held = data.holdings.find((h) => data.taxLots.some((l) => l.holdingId === h.id))!;
  const { symbol } = data.securities.find((s) => s.id === held.securityId)!;
  const one = await look({ kind: 'investments', text: symbol.toLowerCase() });
  expect(one.label).toBe(`Investments with "${symbol.toLowerCase()}"`);
  expect(one.found).toMatch(/\n {2}bought \d{4}-\d\d-\d\d: [\d.]+, cost .*(long|short)-term/);
  expect((await look({ kind: 'investments', text: 'zzz' })).found).toBe('Not held.');

  const trades = await look({ kind: 'trades', from: '2020-01-01', to: TODAY });
  const { activities } = data;
  expect(trades.lines[0]).toMatch(/^In all, minus is money paid: /);
  expect(trades.found).toContain(
    activities
      .map((a) => a.date)
      .sort()
      .at(-1)!,
  );
  expect((await look({ kind: 'trades' })).label).toBe('Trades and dividends, since Jan 1, 2026');
  if (activities.some((a) => a.type === 'sell'))
    expect(trades.found).toMatch(/Gains from sales, first bought is first sold: /);
});

it('finds items on receipts and in orders', async () => {
  const stamps = { createdAt: `${TODAY}T00:00:00.000Z`, updatedAt: `${TODAY}T00:00:00.000Z` };
  await insertStatement(db, receiptsTable, {
    id: 'r1',
    r2Key: 'receipts/r1.jpg',
    merchant: 'Corner Market',
    date: '2026-10-12',
    total: 1_250,
    subtotal: null,
    tax: null,
    tip: null,
    currency: 'USD',
    lineItems: [
      { id: 'l1', description: 'Oat milk', quantity: null, amount: 450, categoryId: null },
      { id: 'l2', description: 'Bread', quantity: null, amount: 800, categoryId: null },
    ],
    matchedTransactionId: null,
    status: 'parsed',
    aiConfidence: 0.9,
    ...stamps,
  }).run();
  const order: Order = {
    id: 'o1',
    source: 'amazon',
    externalOrderId: '111-0000000-0000001',
    orderedOn: '2026-10-20',
    total: 3_000,
    currency: 'USD',
    items: [
      { title: 'USB cable', quantity: 2, amount: 1_800 },
      { title: 'Milk frother', quantity: 1, amount: 1_200 },
    ],
    shipments: [],
    matchedTransactionId: null,
    status: 'unmatched',
    ...stamps,
  };
  await insertStatement(db, ordersTable, order).run();
  const milk = await look({ kind: 'receipts', text: 'milk' });
  expect(milk.label).toBe('Receipts and orders with "milk", all dates');
  expect(milk.lines).toEqual([
    '2 found, newest first:',
    '2026-10-20 | Amazon order | $30.00 in all: Milk frother $12.00',
    '2026-10-12 | receipt from Corner Market | $12.50 in all: Oat milk $4.50',
  ]);
  expect((await look({ kind: 'receipts', text: 'amazon' })).lines[1]).toBe(
    '2026-10-20 | Amazon order | $30.00 in all: 2 x USB cable $18.00; Milk frother $12.00',
  );
  expect((await look({ kind: 'receipts', from: '2026-10-15' })).lines[0]).toBe(
    '1 found, newest first:',
  );
  expect((await look({ kind: 'receipts', text: 'caviar' })).found).toBe('None found.');
});

it('says who owes what, and every purchase behind it', async () => {
  expect((await look({ kind: 'shared' })).found).toBe('Costs are not shared with anyone.');
  for (const [id, name] of [
    ['tag_person_ana', 'Ana'],
    ['tag_person_ravi', 'Ravi'],
  ] as const)
    await insertStatement(db, tagsTable, { id, name, color: 'c1' }).run();
  const card = await addAccount({ type: 'credit_card', name: 'Blue card' });
  const bank = await addAccount({ type: 'checking', name: 'Main bank' });
  const dinner = await purchase(card, '2026-10-20', 'Noodle House', -9_000, {
    categoryId: 'cat_dining',
  });
  await splitTransaction(db, {
    parentTransactionId: dinner.id,
    idempotencyKey: 'share_1',
    lines: shareLines(
      dinner,
      {
        mine: 1,
        others: [
          { person: 'tag_person_ana', weight: 1 },
          { person: 'tag_person_ravi', weight: 1 },
        ],
      },
      { nameOf: (id) => (id.endsWith('ana') ? 'Ana' : 'Ravi'), othersCategoryId: 'cat_transfer' },
    ),
  });
  await purchase(bank, '2026-10-25', 'Zelle from Ana', 1_000, {
    kind: 'transfer',
    tagIds: ['tag_person_ana'],
  });
  const all = await look({ kind: 'shared' });
  expect(all.lines).toEqual(['Ana owes them $20.00', 'Ravi owes them $30.00']);
  const ana = await look({ kind: 'shared', text: 'ana' });
  expect(ana.label).toBe('Shared costs with ana');
  expect(ana.lines).toEqual([
    'Ana owes them $20.00. Newest first, plus adds to what Ana owes:',
    '2026-10-25 | payment: Zelle from Ana | -$10.00',
    '2026-10-20 | Noodle House, $90.00 in all | +$30.00',
  ]);
  expect((await look({ kind: 'shared', text: 'Zed' })).found).toBe(
    'There is nobody called "Zed". People: Ana, Ravi.',
  );
  // The parts of others are listed as such and are in no total.
  const noodles = await look({ kind: 'transactions', text: 'noodle' });
  expect(noodles.lines[0]).toBe('1 found. Spending $30.00, income $0.00.');
  expect(noodles.found).toContain('not counted: the part of Ravi');
  const withAna = await look({ kind: 'transactions', tag: 'Ana' });
  expect(withAna.label).toBe('Transactions shared with Ana, all dates');
  expect(withAna.found).toContain('not counted: settled with Ana');
});

it('says how far goals are', async () => {
  const savings = await addAccount({ type: 'savings', balance: 250_000 });
  for (const goal of [
    { id: 'g1', name: 'Rainy day', targetAmount: 1_000_000, accountIds: [savings.id] },
    { id: 'g2', name: 'Bike', targetAmount: 60_000, accountIds: [], manualProgress: 15_000 },
    { id: 'g3', name: 'Gone', targetAmount: 60_000, accountIds: ['acc_deleted'] },
  ])
    await insertStatement(db, goalsTable, {
      kind: 'savings',
      currency: 'USD',
      targetDate: '2027-05-31',
      manualProgress: null,
      color: 'c1',
      ...goal,
    }).run();
  const { lines } = await look({ kind: 'goals' });
  expect(lines[0]).toMatch(
    /^Rainy day \(savings\): \$2,500\.00 of \$10,000\.00 \(25%\), by 2027-05-31, needs \$[\d,.]+ a month$/,
  );
  expect(lines[1]).toContain('Bike (savings): $150.00 of $600.00 (25%)');
  expect(lines[2]).toBe('Gone (savings): target $600.00, how far it is is not known');
});

it('says what is left on gift cards, and never their code', async () => {
  const pass: Pass = {
    id: 'p1',
    kind: 'gift_card',
    name: 'Invented bookshop card',
    merchant: 'Invented Books',
    currency: 'USD',
    startingBalance: 5_000,
    entries: [{ id: 'e1', date: '2026-11-02', amount: -1_250, note: 'Paperbacks' }],
    code: '6006491234567890',
    codeFormat: 'code128',
    sealedPin: `1.0a1b2c3d.${'Qk9P'.repeat(20)}`,
    expiresOn: '2027-01-31',
    notes: null,
    archived: false,
    createdAt: `${TODAY}T00:00:00.000Z`,
    updatedAt: `${TODAY}T00:00:00.000Z`,
  };
  await insertStatement(db, passesTable, pass).run();
  await insertStatement(db, passesTable, {
    ...pass,
    id: 'p2',
    name: 'Used up',
    archived: true,
  }).run();
  const { found } = await look({ kind: 'cards' });
  // Neither the code nor the PIN: with them anybody can spend it.
  expect(found).toBe(
    'Invented bookshop card at Invented Books (gift card), $37.50 left, runs out 2027-01-31',
  );
});

it('answers every look-up in words when there is nothing yet', async () => {
  for (const kind of Object.keys(LOOKUPS)) {
    const { label, found } = await look({ kind });
    expect(label).toBeTruthy();
    expect(found).toMatch(/^[A-Z][^]*\.$/);
  }
});

describe('reading what the AI asks for', () => {
  const read = (q: Record<string, unknown>) => lookupSchema.safeParse(q);
  it('forgives small slips and refuses a look-up there is not', () => {
    expect(
      read({ kind: 'spending', from: '2026-02', to: '2026-02', by: 'colour', text: '  ' }).data,
    ).toEqual({
      kind: 'spending',
      text: null,
      from: '2026-02-01',
      to: '2026-02-28',
      account: null,
      category: null,
      tag: null,
      only: null,
      by: null,
      order: null,
    });
    expect(
      read({ kind: 'transactions', from: '2026-10-05T00:00:00Z', to: 'soon' }).data,
    ).toMatchObject({ from: '2026-10-05', to: null });
    expect(read({ kind: 'delete_everything' }).success).toBe(false);
  });
  it('writes dates the way people do', () => {
    expect(rangeText(null, null)).toBe('all dates');
    expect(rangeText('2026-01-01', '2026-12-31')).toBe('2026');
    expect(rangeText('2026-02-01', '2026-02-28')).toBe('February 2026');
    expect(rangeText('2026-02-03', '2026-02-03')).toBe('Feb 3, 2026');
    expect(rangeText('2025-12-20', '2026-01-10')).toBe('Dec 20, 2025 to Jan 10, 2026');
    expect(rangeText(null, '2026-01-10')).toBe('until Jan 10, 2026');
  });
});
