import {
  addDays,
  DEFAULT_MONEY_POLICIES,
  type Account,
  type DebtTerms,
  type FinanceDataset,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { txn } from '../../features/reports/__tests__/txn';
import { debtsOf, openDebts, type Debt } from '../debts';
import { buildLookups } from '../selectors';

/** All data is invented. */
const today = '2026-11-05';
const sample = createSampleData({ today });
const read = (data: FinanceDataset, terms?: Record<string, DebtTerms>, on = today) =>
  debtsOf(data, buildLookups(data, DEFAULT_MONEY_POLICIES), terms, on);
const one = (debts: readonly Debt[], id: string) => debts.find((d) => d.account.id === id)!;

const card: Account = {
  ...sample.accounts.find((a) => a.id === 'acc_card_travel')!,
  id: 'card',
  name: 'Blue Card',
  balance: 40_000,
  interestRate: null,
};
/** One card alone, with what was paid into it. */
const alone = (
  account: Partial<Account>,
  transactions: Transaction[] = [],
  recurring: RecurringItem[] = [],
): FinanceDataset => ({
  ...sample,
  accounts: [{ ...card, ...account }],
  transactions,
  transferLinks: [],
  recurring,
  balanceHistory: [30, 60, 90].map((ago) => ({
    ...sample.balanceHistory[0]!,
    accountId: 'card',
    date: addDays(today, -ago),
    balance: 50_000,
    currency: 'USD' as const,
  })),
});
const paid = (date: string, amount = 10_000) =>
  txn({ accountId: 'card', date, amount, categoryId: 'cat_card_payment' });

describe('cards and loans', () => {
  it("go by the bank's dates, and a loan with a bill is left to the bill", () => {
    const debts = read(sample);
    const cashback = one(debts, 'acc_card_cashback');
    expect(cashback.due).toMatchObject({ date: '2026-11-27', state: 'coming', least: 3_500 });
    expect(cashback.toPay).toBe(3_500);
    expect(cashback.bill).toBeNull();
    const loan = one(debts, 'acc_auto_loan');
    expect(loan.bill?.id).toBe('rec_auto_loan');
    // Nothing is known about this one.
    expect(one(debts, 'acc_card_travel').due).toBeNull();
    expect(openDebts(debts, today, 30).map((d) => d.account.id)).toEqual(['acc_card_cashback']);
    expect(openDebts(debts, today, 14)).toEqual([]);
    expect(debts.map((d) => d.account.type)).not.toContain('checking');
  });

  it('asks for the whole statement of a card paid in full', () => {
    const debts = read(sample, { acc_card_cashback: { paidInFull: true } });
    expect(one(debts, 'acc_card_cashback').toPay).toBe(98_215);
    // Without a statement nobody can say how much that is, and the minimum would mislead.
    const typed = read(alone({}), { card: { dueDay: 9, minimum: 2_500, paidInFull: true } });
    expect(one(typed, 'card')).toMatchObject({ toPay: null, due: { date: '2026-11-09' } });
  });

  it('counts a payment for the date it was made for', () => {
    const terms = { card: { dueDay: 9, minimum: 2_500 } };
    expect(one(read(alone({}), terms), 'card').due?.state).toBe('coming');
    const after = read(alone({}, [paid('2026-11-02')]), terms);
    expect(one(after, 'card')).toMatchObject({ due: { state: 'paid', paid: 10_000 }, toPay: 0 });
    expect(openDebts(after, today, 14)).toEqual([]);
    const part = read(alone({}, [paid('2026-11-02', 1_000)]), terms);
    expect(one(part, 'card')).toMatchObject({ due: { state: 'coming' }, toPay: 1_500 });
  });

  it('tells about a missed date for a week, and only where payments were seen before', () => {
    const terms = { card: { dueDay: 2, minimum: 2_500 } };
    const seen = alone({}, [paid('2026-09-01')]);
    expect(one(read(seen, terms), 'card').due).toMatchObject({ date: '2026-11-02', state: 'late' });
    expect(openDebts(read(seen, terms), today, 14)).toHaveLength(1);
    expect(one(read(alone({}), terms), 'card').due).toMatchObject({ date: '2026-12-02' });
    expect(one(read(seen, terms, '2026-11-10'), 'card').due?.date).toBe('2026-12-02');
  });

  it('finds the bill by its amount and day when no payment shows which one it is', () => {
    const bill: RecurringItem = {
      ...sample.recurring.find((r) => r.id === 'rec_internet')!,
      id: 'rec_card',
      name: 'Blue Card payment',
      expectedAmount: -2_500,
      nextDueDate: '2026-11-08',
    };
    const terms = { card: { dueDay: 9, minimum: 2_500 } };
    expect(one(read(alone({}, [], [bill]), terms), 'card').bill?.id).toBe('rec_card');
    const other = { ...bill, expectedAmount: -2_600 };
    expect(one(read(alone({}, [], [other]), terms), 'card').bill).toBeNull();
    const paused = { ...bill, status: 'paused' as const };
    expect(one(read(alone({}, [], [paused]), terms), 'card').bill).toBeNull();
  });

  it('leaves out hidden accounts', () => {
    expect(read(alone({ hidden: true }))).toEqual([]);
  });
});
