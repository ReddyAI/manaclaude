import {
  addDays,
  daysBetween,
  formatComingDate,
  formatShortDate,
  LATE_FOR,
  scheduledDate,
  type BillCharges,
  type LocalDate,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';

/** What to say about a bill: when it is due, whether it is late, whether it has stopped. */

/** Due before today and not charged. */
export const isLate = (item: RecurringItem, today: LocalDate): boolean =>
  item.status === 'active' && item.nextDueDate !== null && item.nextDueDate < today;

/** "Tomorrow", "Jan 9", "Was due Dec 12". */
export function whenLabel(item: RecurringItem, today: LocalDate): string {
  if (!item.nextDueDate) return 'Not scheduled';
  const days = daysBetween(today, item.nextDueDate);
  if (days < 0) return `Was due ${formatShortDate(item.nextDueDate, today)}`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return formatComingDate(item.nextDueDate, today);
}

/** A few days for a charge that comes in late, before an account counts as up to date. */
const SETTLES_IN = 3;

/** The day of each account's newest transaction. */
export function newestByAccount(
  transactions: readonly Transaction[],
): ReadonlyMap<string, LocalDate> {
  const newest = new Map<string, LocalDate>();
  for (const t of transactions)
    if ((newest.get(t.accountId) ?? '') < t.date) newest.set(t.accountId, t.date);
  return newest;
}

/**
 * Bills and subscriptions that should have been charged some time ago and
 * weren't, though their account has newer transactions: cancelled, most likely.
 */
export function stopped(
  items: readonly RecurringItem[],
  newest: ReadonlyMap<string, LocalDate>,
  today: LocalDate,
): RecurringItem[] {
  return items.filter((item) => {
    if (item.kind === 'income' || item.kind === 'transfer' || item.lastDate === null) return false;
    if (!isLate(item, today) || item.nextDueDate === null || item.accountId === null) return false;
    if (daysBetween(item.nextDueDate, today) <= Math.max(14, LATE_FOR[item.frequency]))
      return false;
    return (newest.get(item.accountId) ?? '') > addDays(item.nextDueDate, SETTLES_IN);
  });
}

/** The first day after today this bill would fall on, for one that is still running. */
export function nextAfter(item: RecurringItem, today: LocalDate): LocalDate | null {
  if (item.nextDueDate === null) return null;
  for (let periods = 0; periods < 1000; periods += 1) {
    const date = scheduledDate(item.nextDueDate, item.frequency, periods, item.priceHistory);
    if (date > today) return date;
  }
  return null;
}

export interface PaidBill {
  item: RecurringItem;
  /** Newest first. */
  charges: readonly Transaction[];
}

/** What went through from `from` on, the latest first. */
export function paidSince(
  items: readonly RecurringItem[],
  charges: BillCharges,
  from: LocalDate,
): PaidBill[] {
  const paid: PaidBill[] = [];
  for (const item of items) {
    const list = (charges.get(item.id) ?? []).filter((t) => t.date >= from);
    if (list.length > 0) paid.push({ item, charges: list });
  }
  return paid.sort(
    (a, b) =>
      b.charges[0]!.date.localeCompare(a.charges[0]!.date) ||
      a.item.name.localeCompare(b.item.name),
  );
}
