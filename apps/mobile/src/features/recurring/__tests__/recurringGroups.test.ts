import type { RecurringItem } from '@manaclaude/shared';
import { chunk, daysLeftInMonth, dueGroupOf, gridColumns, groupByDue } from '../recurringGroups';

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

describe('recurring grouping', () => {
  it('counts days to the end of the month', () => {
    expect(daysLeftInMonth('2026-03-14')).toBe(17);
    expect(daysLeftInMonth('2026-02-28')).toBe(0);
  });

  it('puts items due by the last day of the month, overdue ones too, in this month', () => {
    expect(dueGroupOf(item({ id: 'a', nextDueDate: '2026-03-31' }), today)).toBe('this_month');
    expect(dueGroupOf(item({ id: 'b', nextDueDate: '2026-03-02' }), today)).toBe('this_month');
    expect(dueGroupOf(item({ id: 'c', nextDueDate: '2026-04-01' }), today)).toBe('later');
    expect(dueGroupOf(item({ id: 'd', nextDueDate: null }), today)).toBe('later');
  });

  it('groups by due, then kind, sorted by date; skips inactive items and transfers', () => {
    const groups = groupByDue(
      [
        item({ id: 'rent', kind: 'bill', nextDueDate: '2026-04-01' }),
        item({ id: 'music', nextDueDate: '2026-03-28' }),
        item({ id: 'video', nextDueDate: '2026-03-16' }),
        item({ id: 'pay', kind: 'income', expectedAmount: 500_000, nextDueDate: '2026-03-30' }),
        item({ id: 'paused', status: 'paused' }),
        item({ id: 'gone', status: 'cancelled' }),
        item({ id: 'move', kind: 'transfer' }),
        item({ id: 'someday', kind: 'bill', nextDueDate: null }),
      ],
      today,
    );
    expect(
      groups.map((g) => ({
        id: g.id,
        title: g.title,
        kinds: g.kinds.map((k) => [k.title, k.items.map((r) => r.id)]),
      })),
    ).toEqual([
      {
        id: 'this_month',
        title: 'Rest of March',
        kinds: [
          ['Subscriptions', ['video', 'music']],
          ['Income', ['pay']],
        ],
      },
      { id: 'later', title: 'After March', kinds: [['Bills', ['rent', 'someday']]] },
    ]);
  });

  it('leaves out an empty group', () => {
    expect(
      groupByDue([item({ id: 'x', nextDueDate: '2026-05-01' })], today).map((g) => g.id),
    ).toEqual(['later']);
    expect(groupByDue([], today)).toEqual([]);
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
