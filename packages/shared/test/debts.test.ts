import { describe, expect, it } from 'vitest';
import {
  debtDue,
  debtFacts,
  nextDueDate,
  payOff,
  type Account,
  type DebtTerms,
  type PlannedDebt,
} from '../src';

describe('when a card or loan falls due', () => {
  it('is this month until the day has passed, then the next', () => {
    expect(nextDueDate(15, '2026-11-05')).toBe('2026-11-15');
    expect(nextDueDate(5, '2026-11-05')).toBe('2026-11-05');
    expect(nextDueDate(4, '2026-11-05')).toBe('2026-12-04');
    expect(nextDueDate(4, '2026-12-05')).toBe('2027-01-04');
  });

  it('uses the last day for one the month does not have', () => {
    expect(nextDueDate(31, '2026-11-05')).toBe('2026-11-30');
    expect(nextDueDate(31, '2027-02-01')).toBe('2027-02-28');
    expect(nextDueDate(30, '2027-01-31')).toBe('2027-02-28');
  });
});

const TODAY = '2026-11-05';
type Asked = Pick<
  Account,
  | 'type'
  | 'balance'
  | 'interestRate'
  | 'nextPaymentDue'
  | 'minimumPayment'
  | 'statementBalance'
  | 'statementDate'
>;
const cardAccount = (over: Partial<Asked> = {}): Asked => ({
  type: 'credit_card',
  balance: 128_433,
  interestRate: '24.99',
  nextPaymentDue: '2026-11-22',
  minimumPayment: 3_500,
  statementBalance: 110_000,
  statementDate: '2026-10-28',
  ...over,
});

describe('what a card or loan asks for', () => {
  it('is what the bank says, and what you typed where you did', () => {
    expect(debtFacts(cardAccount(), undefined, TODAY)).toEqual({
      due: '2026-11-22',
      dueDay: 22,
      minimum: 3_500,
      rate: 24.99,
      statement: { balance: 110_000, date: '2026-10-28' },
    });
    expect(
      debtFacts(cardAccount(), { dueDay: 3, minimum: 5_000, interestRate: '19.5' }, TODAY),
    ).toMatchObject({ due: '2026-12-03', dueDay: 3, minimum: 5_000, rate: 19.5 });
  });

  it('moves on by a month when the bank has not said anything newer', () => {
    const facts = debtFacts(cardAccount(), undefined, '2026-11-23');
    expect(facts.due).toBe('2026-12-22');
    // The statement was for the date that has passed.
    expect(facts.statement).toBeNull();
  });

  it('is nothing where nobody says anything', () => {
    const manual = cardAccount({
      interestRate: null,
      nextPaymentDue: undefined,
      minimumPayment: undefined,
      statementBalance: undefined,
      statementDate: undefined,
    });
    expect(debtFacts(manual, undefined, TODAY)).toEqual({
      due: null,
      dueDay: null,
      minimum: null,
      rate: null,
      statement: null,
    });
  });
});

describe('how a due date stands', () => {
  const stand = (
    account: Partial<Asked> = {},
    payments: [string, number][] = [],
    {
      terms,
      today = TODAY,
      owed = 90_000 as number | null,
    }: {
      terms?: DebtTerms;
      today?: string;
      owed?: number | null;
    } = {},
  ) => {
    const a = cardAccount(account);
    return debtDue({
      account: a,
      facts: debtFacts(a, terms, today),
      terms,
      payments: payments.map(([date, amount]) => ({ date, amount })),
      owedOn: () => owed,
      today,
    });
  };

  it('is still to come until the minimum is in', () => {
    expect(stand()).toEqual({
      date: '2026-11-22',
      state: 'coming',
      paid: 0,
      least: 3_500,
      statementLeft: 110_000,
    });
    // One before the statement was for the month before.
    expect(stand({}, [['2026-10-26', 80_000]])).toMatchObject({ state: 'coming', paid: 0 });
    expect(stand({}, [['2026-11-02', 2_000]])).toMatchObject({ state: 'coming', least: 1_500 });
    expect(stand({}, [['2026-11-02', 10_000]])).toEqual({
      date: '2026-11-22',
      state: 'paid',
      paid: 10_000,
      least: 0,
      statementLeft: 100_000,
    });
  });

  it('is paid with the whole statement where a card is always paid in full', () => {
    const terms = { paidInFull: true };
    expect(stand({}, [['2026-11-02', 10_000]], { terms })).toMatchObject({ state: 'coming' });
    expect(stand({}, [['2026-11-02', 110_000]], { terms })).toMatchObject({
      state: 'paid',
      statementLeft: 0,
    });
  });

  it('is nothing to think of when nothing is owed', () => {
    expect(stand({ balance: 0 })).toBeNull();
    // Everything on it is newer than a statement of nothing.
    expect(stand({ statementBalance: 0 })).toBeNull();
    expect(stand({ nextPaymentDue: null })).toBeNull();
    // Paid off this month: that is worth saying.
    expect(stand({ balance: 0 }, [['2026-11-02', 110_000]])).toMatchObject({ state: 'paid' });
  });

  it('counts payments of the last three weeks where there is no statement', () => {
    const typed = {
      nextPaymentDue: undefined,
      minimumPayment: undefined,
      statementBalance: undefined,
      statementDate: undefined,
    };
    const terms = { dueDay: 20 };
    expect(stand(typed, [['2026-10-29', 100]], { terms })).toMatchObject({
      date: '2026-11-20',
      state: 'coming',
      least: null,
      statementLeft: null,
    });
    expect(stand(typed, [['2026-10-31', 100]], { terms })).toMatchObject({ state: 'paid' });
  });

  it('takes any payment on a loan for its payment', () => {
    const loan = { type: 'loan', statementBalance: undefined, minimumPayment: 45_218 } as const;
    expect(stand(loan, [['2026-11-04', 38_940]])).toMatchObject({ state: 'paid' });
  });

  it('is late for a week when nothing came in for a date that has passed', () => {
    const paidBefore: [string, number][] = [['2026-10-20', 40_000]];
    const at = (today: string, payments = paidBefore, owed: number | null = 90_000) =>
      stand({}, payments, { today, owed });
    expect(at('2026-11-22')).toMatchObject({ date: '2026-11-22', state: 'coming' });
    expect(at('2026-11-23')).toEqual({
      date: '2026-11-22',
      state: 'late',
      paid: 0,
      least: 3_500,
      statementLeft: null,
    });
    expect(at('2026-11-30')).toMatchObject({ date: '2026-12-22', state: 'coming' });
    // Paid in time, or a day after.
    expect(at('2026-11-23', [['2026-11-21', 3_500]])).toMatchObject({ date: '2026-12-22' });
    expect(at('2026-11-24', [...paidBefore, ['2026-11-23', 3_500]])).toMatchObject({
      date: '2026-12-22',
    });
    // An account that never lists payments, or owed nothing then, says nothing.
    expect(at('2026-11-23', [])).toMatchObject({ date: '2026-12-22' });
    expect(at('2026-11-23', paidBefore, 0)).toMatchObject({ date: '2026-12-22' });
    expect(at('2026-11-23', paidBefore, null)).toMatchObject({ date: '2026-12-22' });
  });
});

const card = (over: Partial<PlannedDebt> = {}): PlannedDebt => ({
  id: 'card',
  balance: 100_000,
  rate: 24,
  minimum: 5_000,
  ...over,
});

describe('paying debts off', () => {
  it('counts the months and the interest of one debt', () => {
    // 1,000 at 2% a month, 200 a month: 1020-200, 836.4-200, 649.13-200, 458.11-200, 263.27-200, 64.54.
    const plan = payOff([card({ minimum: 20_000 })], null);
    expect(plan.months).toBe(6);
    expect(plan.owed).toEqual([100_000, 82_000, 63_640, 44_913, 25_811, 6_327, 0]);
    expect(plan.interest).toBe(2_000 + 1_640 + 1_273 + 898 + 516 + 127);
    expect(plan.doneIn.get('card')).toBe(6);
  });

  it('is quicker and cheaper with something on top', () => {
    const minimum = payOff([card()], null);
    const more = payOff([card()], { extra: 5_000, order: 'rate' });
    expect(more.months!).toBeLessThan(minimum.months!);
    expect(more.interest).toBeLessThan(minimum.interest);
  });

  it('never ends when the minimum does not cover the interest', () => {
    const plan = payOff([card({ minimum: 1_900 })], null);
    expect(plan.months).toBeNull();
    expect(plan.doneIn.size).toBe(0);
    // A little on top turns that round.
    expect(payOff([card({ minimum: 1_900 })], { extra: 1_000, order: 'rate' }).months).toBe(60);
  });

  const debts = [
    card({ id: 'dear', balance: 200_000, rate: 24, minimum: 6_000 }),
    card({ id: 'small', balance: 50_000, rate: 6, minimum: 5_000 }),
  ];

  it('puts the money on top on the dearest debt or the smallest one', () => {
    const dearest = payOff(debts, { extra: 20_000, order: 'rate' });
    const smallest = payOff(debts, { extra: 20_000, order: 'balance' });
    expect(smallest.doneIn.get('small')).toBe(3);
    expect(dearest.doneIn.get('small')!).toBeGreaterThan(3);
    // The dearest first never costs more interest.
    expect(dearest.interest).toBeLessThan(smallest.interest);
  });

  it('passes on what a finished debt used to take', () => {
    const plan = payOff(debts, { extra: 0, order: 'rate' });
    const alone = payOff(debts, null);
    expect(plan.doneIn.get('small')).toBe(alone.doneIn.get('small'));
    expect(plan.doneIn.get('dear')!).toBeLessThan(alone.doneIn.get('dear')!);
  });

  it('has nothing to do without a debt', () => {
    expect(payOff([], null)).toMatchObject({ months: 0, interest: 0, owed: [0] });
    expect(payOff([card({ balance: 0 })], { extra: 100, order: 'rate' }).months).toBe(0);
  });

  it('takes a debt without interest', () => {
    const plan = payOff([card({ rate: 0, balance: 10_000 })], null);
    expect(plan).toMatchObject({ months: 2, interest: 0 });
  });
});
