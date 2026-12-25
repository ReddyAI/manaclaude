import {
  daysBetween,
  formatMonth,
  lastDayOfMonth,
  monthOf,
  type LocalDate,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { breakpoints } from '../../design/themes';
import type { PaidBill } from './billFacts';

/**
 * Grouping for the Recurring screen: active items by what is still due this
 * month, what went through already and what comes later, and inside each by kind.
 */

export type DueGroupId = 'this_month' | 'paid' | 'later' | 'quiet';
export type ListedKind = 'subscription' | 'bill' | 'income';

export interface ListedBill {
  item: RecurringItem;
  /** This month's charges, newest first, in the group of what went through. */
  charges?: readonly Transaction[];
  /** It is listed as due again this month as well. */
  twice?: boolean;
}

export interface KindGroup {
  kind: ListedKind;
  title: string;
  bills: ListedBill[];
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

const byDue = (a: RecurringItem, b: RecurringItem) =>
  (a.nextDueDate ?? '9999').localeCompare(b.nextDueDate ?? '9999') || a.name.localeCompare(b.name);

/**
 * Active bills, subscriptions and income: due on or before the month's last day
 * (late ones included), charged this month, due after it, and those that look
 * like they have stopped. One charged this month and due again in it, such as a
 * weekly one, is in both. Empty groups are left out, and transfers are not listed.
 */
export function groupByDue(
  items: readonly RecurringItem[],
  /** Charged since the month began, latest first. */
  paid: readonly PaidBill[],
  /** The ids of those that look like they have stopped. */
  quiet: ReadonlySet<string>,
  today: LocalDate,
): DueGroup[] {
  const end = lastDayOfMonth(monthOf(today));
  const active = items.filter((r) => r.status === 'active').sort(byDue);
  const isDue = (r: RecurringItem) =>
    !quiet.has(r.id) && r.nextDueDate !== null && r.nextDueDate <= end;
  const paidIds = new Set(paid.map((p) => p.item.id));
  const month = formatMonth(monthOf(today)).split(' ')[0];
  const listed = (keep: (r: RecurringItem) => boolean): ListedBill[] =>
    active.filter(keep).map((item) => ({ item }));
  const groups: { id: DueGroupId; title: string; bills: ListedBill[] }[] = [
    { id: 'this_month', title: `Rest of ${month}`, bills: listed(isDue) },
    {
      id: 'paid',
      title: `Paid in ${month}`,
      bills: paid
        .filter((p) => p.item.status === 'active')
        .map((p) => ({ ...p, twice: isDue(p.item) })),
    },
    {
      id: 'later',
      title: `After ${month}`,
      bills: listed((r) => !quiet.has(r.id) && !isDue(r) && !paidIds.has(r.id)),
    },
    {
      id: 'quiet',
      title: 'Not charged lately',
      bills: listed((r) => quiet.has(r.id) && !paidIds.has(r.id)),
    },
  ];
  return groups
    .map(({ bills, ...g }) => ({
      ...g,
      kinds: KINDS.map((k) => ({
        ...k,
        bills: bills.filter((b) => b.item.kind === k.kind),
      })).filter((k) => k.bills.length > 0),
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
