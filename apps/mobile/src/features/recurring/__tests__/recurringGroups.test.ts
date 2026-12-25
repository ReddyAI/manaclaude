import type { RecurringItem, Transaction } from '@manaclaude/shared';
import type { PaidBill } from '../billFacts';
import { chunk, daysLeftInMonth, gridColumns, groupByDue, type DueGroup } from '../recurringGroups';

const item = (over: Partial<RecurringItem> & Pick<RecurringItem, 'id'>): RecurringItem => ({
  name: over.id,
  merchantId: null,
  categoryId: null,
  accountId: null,
  kind: 'subscription',
  frequency: 'monthly',
  expectedAmount: -1_000,
  currency: 'USD',
  isVariable: false,
  lastDate: null,
  nextDueDate: '2026-03-20',
  status: 'active',
  decision: null,
  priceHistory: [],
  detectedBy: 'user',
  aiConfidence: null,
  ...over,
});

const today = '2026-03-14';
const paidOn = (bill: RecurringItem, ...dates: string[]): PaidBill => ({
  item: bill,
  charges: dates.map((date) => ({ id: `${bill.id}-${date}`, date }) as Transaction),
});
const none = new Set<string>();
const shape = (groups: DueGroup[]) =>
  groups.map((g) => ({
    id: g.id,
    title: g.title,
    kinds: g.kinds.map((k) => [k.title, k.bills.map((b) => b.item.id)]),
  }));

describe('recurring grouping', () => {
  it('counts days to the end of the month', () => {
    expect(daysLeftInMonth('2026-03-14')).toBe(17);
    expect(daysLeftInMonth('2026-02-28')).toBe(0);
  });

  it('puts items due by the last day of the month, late ones too, in this month', () => {
    const items = [
      item({ id: 'last', nextDueDate: '2026-03-31' }),
      item({ id: 'late', nextDueDate: '2026-03-02' }),
      item({ id: 'next', nextDueDate: '2026-04-01' }),
      item({ id: 'someday', nextDueDate: null }),
    ];
    expect(shape(groupByDue(items, [], none, today))).toEqual([
      { id: 'this_month', title: 'Rest of March', kinds: [['Subscriptions', ['late', 'last']]] },
      { id: 'later', title: 'After March', kinds: [['Subscriptions', ['next', 'someday']]] },
    ]);
  });

  it('groups by due, then kind, sorted by date; skips inactive items and transfers', () => {
    const items = [
      item({ id: 'rent', kind: 'bill', nextDueDate: '2026-04-01' }),
      item({ id: 'music', nextDueDate: '2026-03-28' }),
      item({ id: 'video', nextDueDate: '2026-03-16' }),
      item({ id: 'pay', kind: 'income', expectedAmount: 500_000, nextDueDate: '2026-03-30' }),
      item({ id: 'paused', status: 'paused' }),
      item({ id: 'gone', status: 'cancelled' }),
      item({ id: 'move', kind: 'transfer' }),
    ];
    expect(shape(groupByDue(items, [], none, today))).toEqual([
      {
        id: 'this_month',
        title: 'Rest of March',
        kinds: [
          ['Subscriptions', ['video', 'music']],
          ['Income', ['pay']],
        ],
      },
      { id: 'later', title: 'After March', kinds: [['Bills', ['rent']]] },
    ]);
  });

  it('lists what went through this month once, and again only when it is due once more', () => {
    const rent = item({ id: 'rent', kind: 'bill', nextDueDate: '2026-04-01' });
    const milk = item({ id: 'milk', frequency: 'weekly', nextDueDate: '2026-03-18' });
    const groups = groupByDue(
      [rent, milk],
      [paidOn(milk, '2026-03-11', '2026-03-04'), paidOn(rent, '2026-03-01')],
      none,
      today,
    );
    expect(shape(groups)).toEqual([
      { id: 'this_month', title: 'Rest of March', kinds: [['Subscriptions', ['milk']]] },
      {
        id: 'paid',
        title: 'Paid in March',
        kinds: [
          ['Subscriptions', ['milk']],
          ['Bills', ['rent']],
        ],
      },
    ]);
    const paid = groups[1]!.kinds.flatMap((k) => k.bills);
    expect(paid.map((b) => [b.item.id, b.charges?.length, b.twice])).toEqual([
      ['milk', 2, true],
      ['rent', 1, false],
    ]);
  });

  it('keeps the ones that look like they have stopped at the end', () => {
    const gym = item({ id: 'gym', nextDueDate: '2026-02-02' });
    const video = item({ id: 'video' });
    expect(shape(groupByDue([gym, video], [], new Set(['gym']), today))).toEqual([
      { id: 'this_month', title: 'Rest of March', kinds: [['Subscriptions', ['video']]] },
      { id: 'quiet', title: 'Not charged lately', kinds: [['Subscriptions', ['gym']]] },
    ]);
  });

  it('leaves out an empty group', () => {
    expect(
      groupByDue([item({ id: 'x', nextDueDate: '2026-05-01' })], [], none, today).map((g) => g.id),
    ).toEqual(['later']);
    expect(groupByDue([], [], none, today)).toEqual([]);
  });

  it('uses 2 grid columns on phones and more on wide screens', () => {
    expect(gridColumns(390)).toBe(2);
    expect(gridColumns(800)).toBe(3);
    expect(gridColumns(1440)).toBe(4);
  });

  it('splits a list into rows', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});
