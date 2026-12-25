import type { FlexMoney, MonthPlan, PlanBill, RecurringItem } from '@manaclaude/shared';
import { headline, spentText } from '../headline';
import { flexPace } from '../pace';
import { billsNote, billWhen, incomeNote, setAsideNote } from '../planText';

const NOW = '2026-11';
const plan = (patch: Partial<MonthPlan>): MonthPlan => ({
  month: NOW,
  currency: 'USD',
  income: 0,
  received: 0,
  payToCome: 0,
  incomeSetIn: null,
  hasPay: true,
  bills: 0,
  billsPaid: 0,
  billsToCome: 0,
  setAside: 0,
  billList: [],
  planned: 0,
  savings: 0,
  leftToSpend: 0,
  spent: 0,
  remaining: 0,
  missingRates: [],
  leftOut: [],
  withoutRate: 0,
  ...patch,
});
const bill = (patch: Partial<PlanBill>, frequency: RecurringItem['frequency'] = 'monthly') =>
  ({
    item: { id: 'b', name: 'Water', frequency } as RecurringItem,
    amount: 0,
    paidOn: [],
    dueOn: [],
    rare: false,
    ...patch,
  }) satisfies PlanBill;

describe('where the income comes from', () => {
  it.each([
    [{ received: 100_00, payToCome: 200_00 }, '$100 in, $200 of pay to come'],
    [{ received: 100_00 }, 'All of it is in'],
    [{ payToCome: 200_00 }, 'Pay that is due'],
    [{ hasPay: false }, 'What came in so far. Tap to say what you expect.'],
    [{ hasPay: false, month: '2026-12' }, 'No regular pay is known. Tap to say what you expect.'],
    [{ month: '2026-10' }, 'What came in'],
    [{ incomeSetIn: NOW, received: 50_00 }, 'You set this. $50 came in so far.'],
    [{ incomeSetIn: '2026-10', month: '2026-10', received: 50_00 }, 'You set this. $50 came in.'],
    [{ incomeSetIn: '2026-12', month: '2026-12' }, 'You set this'],
    [{ incomeSetIn: '2026-09' }, 'As you set for September'],
  ])('%j', (patch, text) => {
    expect(incomeNote(plan(patch), NOW)).toBe(text);
  });
});

describe('the bills', () => {
  it.each([
    [{}, 'None'],
    [{ month: '2026-12' }, 'None due'],
    [{ bills: 9, billsPaid: 9 }, 'All paid'],
    [{ bills: 9, billsPaid: 9, month: '2026-10' }, 'Paid'],
    [{ bills: 900, billsToCome: 900 }, 'Still to come'],
    [{ bills: 900, billsPaid: 500, billsToCome: 400 }, '$5 paid, $4 to come'],
  ])('%j', (patch, text) => {
    expect(billsNote(plan(patch), NOW)).toBe(text);
  });

  it('names one that comes less often, or counts them', () => {
    const rare = bill({ rare: true });
    expect(setAsideNote(plan({ billList: [bill({}), rare] }))).toBe("A month's share of Water");
    expect(setAsideNote(plan({ billList: [rare, rare] }))).toBe(
      "A month's share of 2 bills that come less often",
    );
  });

  it('says when each went out or will', () => {
    const today = '2026-11-10';
    expect(billWhen(bill({ paidOn: ['2026-11-03'] }), today)).toBe('Paid Nov 3');
    expect(billWhen(bill({ dueOn: ['2026-11-10'] }), today)).toBe('Due Nov 10');
    expect(billWhen(bill({ dueOn: ['2026-11-08'] }), today)).toBe('Was due Nov 8');
    expect(
      billWhen(
        bill({ paidOn: ['2026-11-02', '2026-11-09'], dueOn: ['2026-11-16', '2026-11-23'] }),
        today,
      ),
    ).toBe('Paid Nov 2 and 9, due Nov 16 and 23');
    expect(billWhen(bill({ rare: true, paidOn: ['2026-11-02'] }, 'annual'), today)).toBe(
      "Every year, a month's share, paid Nov 2",
    );
  });
});

describe('the number on top', () => {
  const LEFT = 660_00;
  const OVER = -1;
  const money = { spent: 1_240_00, of: 1_900_00, left: LEFT };
  it('gives a share for each day left', () => {
    expect(spentText(money, 7, 'USD')).toBe('$1,240 of $1,900 spent, about $94 a day for 7 days');
    expect(spentText(money, 1, 'USD')).toBe('$1,240 of $1,900 spent, last day');
    expect(spentText(money, 0, 'USD')).toBe('$1,240 of $1,900 spent');
    expect(spentText({ ...money, left: OVER }, 7, 'USD')).toBe(
      '$1,240 of $1,900 spent, 7 days to go',
    );
  });

  it('is the budgets, or the flexible money in Flex mode', () => {
    const budget = { totalBudgeted: 5_000_00, totalSpent: 4_000_00 };
    expect(headline(budget, null, NOW, 7, 'USD')).toEqual({
      label: 'Left to spend in November',
      left: budget.totalBudgeted - budget.totalSpent,
      caption: '$4,000 of $5,000 spent, 7 days to go',
    });
    expect(headline({ ...budget, totalSpent: 6_000_00 }, null, NOW, 0, 'USD')).toEqual({
      label: 'Over budget in November',
      left: -budget.totalBudgeted / 5,
      caption: '$6,000 of $5,000 spent',
    });
    const flex: FlexMoney = { budgeted: 1_900_00, spent: 1_240_00, left: LEFT, unbudgeted: 0 };
    expect(headline(budget, flex, NOW, 7, 'USD')).toEqual({
      label: 'Flexible money left in November',
      left: LEFT,
      caption: '$1,240 of $1,900 spent, about $94 a day for 7 days',
    });
    expect(headline(budget, { ...flex, left: OVER }, NOW, 7, 'USD').label).toBe(
      'Over your flexible money in November',
    );
  });

  it('is ahead past an even share and a tenth, and over once it is gone', () => {
    const pace = (spent: number) => flexPace({ budgeted: 3000, spent, left: 3000 - spent }, 1 / 3);
    expect(pace(1100)).toBe('under');
    expect(pace(1101)).toBe('ahead');
    expect(pace(3001)).toBe('over');
  });
});
