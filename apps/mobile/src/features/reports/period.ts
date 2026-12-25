import {
  addMonthsToMonth,
  daysInMonth,
  firstDayOfMonth,
  formatMonth,
  formatMonthShort,
  formatShortDate,
  lastDayOfMonth,
  monthOf,
  type LocalDate,
  type YearMonth,
} from '@manaclaude/shared';

/** The periods the cash-flow report offers. */
export type PeriodPreset =
  'this_month' | 'last_month' | 'last_3_months' | 'this_year' | 'last_12_months' | 'custom';

export const PERIOD_PRESETS: readonly { value: PeriodPreset; label: string }[] = [
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_3_months', label: 'Last 3 months' },
  { value: 'this_year', label: 'This year' },
  { value: 'last_12_months', label: 'Last 12 months' },
  { value: 'custom', label: 'Custom' },
];

export interface ReportPeriod {
  from: LocalDate;
  /** Never later than today. */
  to: LocalDate;
  /** Every calendar month the period touches, oldest first. */
  months: YearMonth[];
  /** "December 2026", "Oct 1 to Dec 14" and the like. */
  label: string;
}

/** Every month from `from` to `to`, both included. */
export function monthsBetween(from: YearMonth, to: YearMonth): YearMonth[] {
  const out: YearMonth[] = [];
  for (let m = from; m <= to && out.length < 240; m = addMonthsToMonth(m, 1)) out.push(m);
  return out;
}

function earlier(a: LocalDate, b: LocalDate): LocalDate {
  return a < b ? a : b;
}

/**
 * The dates a preset covers. "Last 3 months" and "Last 12 months" include the
 * current month so far; "Last month" is the whole previous month. A custom
 * range covers whole months from `custom.from` to `custom.to` (swapped if
 * given the wrong way round), stopping at today.
 */
export function resolvePeriod(
  preset: PeriodPreset,
  today: LocalDate,
  custom?: { from: YearMonth; to: YearMonth },
): ReportPeriod {
  const month = monthOf(today);
  let fromMonth: YearMonth;
  let toMonth: YearMonth = month;
  switch (preset) {
    case 'this_month':
      fromMonth = month;
      break;
    case 'last_month':
      fromMonth = addMonthsToMonth(month, -1);
      toMonth = fromMonth;
      break;
    case 'last_3_months':
      fromMonth = addMonthsToMonth(month, -2);
      break;
    case 'this_year':
      fromMonth = `${today.slice(0, 4)}-01`;
      break;
    case 'last_12_months':
      fromMonth = addMonthsToMonth(month, -11);
      break;
    case 'custom': {
      const a = custom?.from ?? month;
      const b = custom?.to ?? month;
      fromMonth = a <= b ? a : b;
      toMonth = a <= b ? b : a;
      if (toMonth > month) toMonth = month;
      if (fromMonth > toMonth) fromMonth = toMonth;
      break;
    }
  }
  const from = firstDayOfMonth(fromMonth);
  const to = earlier(lastDayOfMonth(toMonth), today);
  const months = monthsBetween(fromMonth, toMonth);
  return { from, to, months, label: periodLabel(from, to, months, today) };
}

function periodLabel(
  from: LocalDate,
  to: LocalDate,
  months: readonly YearMonth[],
  today: LocalDate,
): string {
  const first = months[0];
  if (months.length === 1 && first) {
    return to === lastDayOfMonth(first)
      ? formatMonth(first)
      : `${formatMonthShort(first)} 1 to ${formatShortDate(to, today)}`;
  }
  return `${formatShortDate(from, today)} to ${formatShortDate(to, today)}`;
}

/**
 * The stretch right before a period, to compare it with: the same number of
 * months, up to the same day when the last one is still running. This year is
 * compared with the same days last year.
 */
export function periodBefore(
  preset: PeriodPreset,
  period: ReportPeriod,
  today: LocalDate,
): { from: LocalDate; to: LocalDate; label: string } {
  const last = period.months.length - 1;
  const by = preset === 'this_year' ? 12 : last + 1;
  const months = period.months.map((m) => addMonthsToMonth(m, -by));
  const end = months[last]!;
  const day = Number(period.to.slice(8, 10));
  const whole = period.to === lastDayOfMonth(period.months[last]!);
  const from = firstDayOfMonth(months[0]!);
  const to =
    whole || day > daysInMonth(end)
      ? lastDayOfMonth(end)
      : `${end}-${String(day).padStart(2, '0')}`;
  return { from, to, label: periodLabel(from, to, months, today) };
}
