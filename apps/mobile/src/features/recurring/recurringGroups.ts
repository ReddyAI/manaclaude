import {
  daysBetween,
  formatMonth,
  lastDayOfMonth,
  monthOf,
  type LocalDate,
  type RecurringItem,
} from '@manaclaude/shared';
import { breakpoints } from '../../design/themes';

/**
 * Copilot-style grouping for the Recurring screen: active items by when they
 * are next due ("Rest of December" or "After December"), and inside each by kind.
 */

export type DueGroupId = 'this_month' | 'later';
export type ListedKind = 'subscription' | 'bill' | 'income';

export interface KindGroup {
  kind: ListedKind;
  title: string;
  items: RecurringItem[];
}

export interface DueGroup {
  id: DueGroupId;
  title: string;
  kinds: KindGroup[];
}

const KINDS: { kind: ListedKind; title: string }[] = [
  { kind: 'subscription', title: 'Subscriptions' },
  { kind: 'bill', title: 'Bills' },
  { kind: 'income', title: 'Income' },
];

/** Days from today to the last day of today's month (0 on the last day). */
export function daysLeftInMonth(today: LocalDate): number {
  return daysBetween(today, lastDayOfMonth(monthOf(today)));
}

/** This month when due on or before the month's last day (overdue included); later otherwise. */
export function dueGroupOf(item: RecurringItem, today: LocalDate): DueGroupId {
  const end = lastDayOfMonth(monthOf(today));
  return item.nextDueDate !== null && item.nextDueDate <= end ? 'this_month' : 'later';
}

const byDue = (a: RecurringItem, b: RecurringItem) =>
  (a.nextDueDate ?? '9999').localeCompare(b.nextDueDate ?? '9999') || a.name.localeCompare(b.name);

/**
 * Active bills, subscriptions and income grouped by when they are due, then by
 * kind, each sorted by due date. Empty groups are left out. Transfers are not
 * listed, as before.
 */
export function groupByDue(items: readonly RecurringItem[], today: LocalDate): DueGroup[] {
  const active = items.filter((r) => r.status === 'active');
  const month = formatMonth(monthOf(today)).split(' ')[0];
  const groups: { id: DueGroupId; title: string }[] = [
    { id: 'this_month', title: `Rest of ${month}` },
    { id: 'later', title: `After ${month}` },
  ];
  return groups
    .map((g) => ({
      ...g,
      kinds: KINDS.map((k) => ({
        ...k,
        items: active.filter((r) => r.kind === k.kind && dueGroupOf(r, today) === g.id).sort(byDue),
      })).filter((k) => k.items.length > 0),
    }))
    .filter((g) => g.kinds.length > 0);
}

/** Grid columns for a window width: 2 on phones, 3 on tablets, 4 on wide screens. */
export function gridColumns(width: number): number {
  if (width < breakpoints.sm) return 2;
  if (width < breakpoints.lg) return 3;
  return 4;
}

/** Splits a list into rows of `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += Math.max(1, size)) out.push(items.slice(i, i + size));
  return out;
}
