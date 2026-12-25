import {
  addDays,
  daysBetween,
  upcomingCharges,
  type LocalDate,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';

/** One bill, subscription or payday on a day of the calendar. */
export interface DueEntry {
  key: string;
  item: RecurringItem;
  /** true for one that already went through this week. */
  paid: boolean;
  /** What was charged, or what is expected. */
  amount: number;
}

export interface CalendarDay {
  date: LocalDate;
  entries: DueEntry[];
}

/** The Sunday on or before a date. */
export function weekStart(date: LocalDate): LocalDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return addDays(date, -new Date(Date.UTC(y, m - 1, d)).getUTCDay());
}

/**
 * Whole weeks from this one on. Days gone show what was charged, from the
 * transactions; today and later show what is expected.
 */
export function calendarDays(
  recurring: readonly RecurringItem[],
  transactions: readonly Transaction[],
  today: LocalDate,
  weeks: number,
): CalendarDay[] {
  const start = weekStart(today);
  const days: CalendarDay[] = Array.from({ length: weeks * 7 }, (_, i) => ({
    date: addDays(start, i),
    entries: [],
  }));
  const last = days[days.length - 1]!.date;
  const byId = new Map(recurring.map((r) => [r.id, r]));
  const put = (date: LocalDate, entry: DueEntry) =>
    days[daysBetween(start, date)]?.entries.push(entry);
  for (const t of transactions) {
    // A charge you split shows once, as the bank took it.
    if (t.date < start || t.date > today || !t.recurringId || t.splitParentId) continue;
    const item = byId.get(t.recurringId);
    if (item && item.kind !== 'transfer')
      put(t.date, { key: t.id, item, paid: true, amount: t.amount });
  }
  for (const { item, date } of upcomingCharges(recurring, today, daysBetween(today, last))) {
    if (item.kind === 'transfer') continue;
    // Charged today already: shown once, as paid.
    if (
      date === today &&
      days[daysBetween(start, today)]?.entries.some((e) => e.item.id === item.id)
    )
      continue;
    put(date, { key: `${item.id}-${date}`, item, paid: false, amount: item.expectedAmount });
  }
  return days;
}
