import {
  addDays,
  addMonths,
  assertMinorUnits,
  formatMoney,
  lastDayOfMonth,
  monthOf,
  PER_YEAR,
  type RecurringItem,
  type RecurringFrequency,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { recurringTable } from '../db/tables';

export function forecastItems(db: D1Database) {
  return selectAll(
    db,
    recurringTable,
    `status = 'active' AND kind <> 'transfer'
    AND (account_id IS NULL OR account_id IN (SELECT id FROM accounts WHERE hidden = 0))`,
  );
}

interface Occurrence {
  item: RecurringItem;
  date: string;
}

/** Derive every date from the original anchor so Jan 31 returns to Mar 31. */
export function scheduledDate(
  anchor: string,
  frequency: RecurringFrequency,
  periods: number,
  history: readonly { date: string }[],
) {
  if (frequency === 'weekly' || frequency === 'biweekly')
    return addDays(anchor, periods * (frequency === 'weekly' ? 7 : 14));
  const next = addMonths(anchor, periods * (12 / PER_YEAR[frequency]));
  const monthEnd = (date: string) => lastDayOfMonth(monthOf(date));
  return anchor === monthEnd(anchor) &&
    history.length >= 3 &&
    history.slice(-3).every((p) => p.date === monthEnd(p.date))
    ? monthEnd(next)
    : next;
}

function schedule(item: RecurringItem, start: string, end: string): Occurrence[] {
  const first = item.nextDueDate;
  if (!first || first < start || first > end) return [];
  const dates: Occurrence[] = [];
  let date = first;
  while (date <= end) {
    dates.push({ item, date });
    date = scheduledDate(first, item.frequency, dates.length, item.priceHistory);
  }
  return dates;
}

/** Upcoming amounts are estimates. A past due date is not proof of payment. */
export function recurringForecast(items: RecurringItem[], from: string, days: number) {
  const through = addDays(from, days - 1);
  const groups = new Map<string, RecurringItem[]>();
  for (const item of items) {
    if (item.status !== 'active' || item.kind === 'transfer') continue;
    const group = groups.get(item.currency) ?? [];
    group.push(item);
    groups.set(item.currency, group);
  }
  const occurrences: Occurrence[] = [];
  const totals = [...groups.keys()].sort().map((currency) => {
    const group = groups.get(currency)!;
    const events = group.flatMap((item) => schedule(item, from, through));
    for (const event of events) occurrences.push(event);
    const income = events.filter((e) => e.item.kind === 'income');
    const charges = events.filter((e) => e.item.kind !== 'income');
    const nextIncome = income.map((e) => e.date).sort()[0] ?? null;
    const sum = (list: Occurrence[]) =>
      list.reduce((n, e) => n + Math.abs(e.item.expectedAmount), 0);
    const received = sum(income);
    const billed = sum(charges);
    const subscriptions = group.filter((r) => r.kind === 'subscription');
    const yearly = (list: RecurringItem[]) =>
      list.reduce((n, r) => n + Math.abs(r.expectedAmount) * PER_YEAR[r.frequency], 0);
    const money = (minor: number) => ({
      currency,
      minor: assertMinorUnits(minor),
      formatted: formatMoney(minor, currency),
    });
    return {
      currency,
      income: money(received),
      billsAndSubscriptions: money(billed),
      net: money(received - billed),
      nextIncome,
      dueBeforeIncome: nextIncome ? money(sum(charges.filter((e) => e.date < nextIncome))) : null,
      dueOnIncomeDay: nextIncome ? money(sum(charges.filter((e) => e.date === nextIncome))) : null,
      annualSubscriptions: money(yearly(subscriptions)),
      annualMarkedForCancellation: money(
        yearly(subscriptions.filter((r) => r.decision === 'cancel')),
      ),
      variableOccurrences: events.filter((e) => e.item.isVariable).length,
      pastDueDates: group.filter((r) => r.nextDueDate && r.nextDueDate < from).length,
      missingDueDates: group.filter((r) => !r.nextDueDate).length,
    };
  });
  occurrences.sort((a, b) => a.date.localeCompare(b.date) || a.item.id.localeCompare(b.item.id));
  return { from, through, totals, occurrences };
}
