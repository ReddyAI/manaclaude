import {
  addDays,
  daysBetween,
  expectedCharges,
  type BillCharges,
  type LocalDate,
  type RecurringItem,
} from '@manaclaude/shared';
import type { OpenDebt } from '../../data/debts';

/** One bill, subscription or payday on a day of the calendar, or a card or loan to pay. */
export interface DueEntry {
  key: string;
  of: { item: RecurringItem; debt?: undefined } | { debt: OpenDebt; item?: undefined };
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
 * Whole weeks from this one on. Days gone show what was charged, and what was
 * due and hasn't come yet; today and later show what is expected.
 */
export function calendarDays(
  recurring: readonly RecurringItem[],
  charges: BillCharges,
  today: LocalDate,
  weeks: number,
  debts: readonly OpenDebt[] = [],
): CalendarDay[] {
  const start = weekStart(today);
  const days: CalendarDay[] = Array.from({ length: weeks * 7 }, (_, i) => ({
    date: addDays(start, i),
    entries: [],
  }));
  const last = days[days.length - 1]!.date;
  const put = (date: LocalDate, entry: DueEntry) =>
    days[daysBetween(start, date)]?.entries.push(entry);
  for (const item of recurring) {
    if (item.kind === 'transfer') continue;
    for (const t of charges.get(item.id) ?? [])
      if (t.date >= start && t.date <= today)
        put(t.date, { key: t.id, of: { item }, paid: true, amount: t.amount });
  }
  for (const { item, date } of expectedCharges(recurring, today, daysBetween(today, last))) {
    if (item.kind === 'transfer') continue;
    // Charged today already: shown once, as paid.
    if (
      date === today &&
      days[daysBetween(start, today)]?.entries.some((e) => e.of.item?.id === item.id)
    )
      continue;
    if (date >= start)
      put(date, {
        key: `${item.id}-${date}`,
        of: { item },
        paid: false,
        amount: item.expectedAmount,
      });
  }
  for (const debt of debts)
    if (debt.due.date >= start && debt.due.date <= last)
      put(debt.due.date, {
        key: `debt-${debt.account.id}`,
        of: { debt },
        paid: false,
        amount: -(debt.toPay ?? 0),
      });
  return days;
}
