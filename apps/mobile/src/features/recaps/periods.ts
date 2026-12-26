import {
  addDays,
  addMonthsToMonth,
  formatMonth,
  formatMonthShort,
  formatShortDate,
  lastDayOfMonth,
  monthlyPeriod,
  monthOf,
  countsUnder,
  summarizeSpending,
  weeklyPeriod,
  type CurrencyCode,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
  type Recap,
  type RecapPeriod,
  type TreatmentContext,
} from '@manaclaude/shared';

/** Bars in the chart: this period and the ones before it. */
export const BARS = 6;

/** The week or month `back` steps ago; 0 is the current one. */
export function periodAt(kind: Recap['kind'], back: number, today: LocalDate): RecapPeriod {
  return kind === 'weekly'
    ? weeklyPeriod(addDays(today, -7 * back))
    : monthlyPeriod(addMonthsToMonth(monthOf(today), -back), today);
}

/** How many months ago a month was; 0 for this one, one still to come or something else. */
export function monthsBack(month: string, today: LocalDate): number {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return 0;
  const [year, now] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return Math.max(0, (year - Number(m[1])) * 12 + now - Number(m[2]));
}

/** "December 2026", "Dec 18 to Dec 24". */
export function periodLabel(period: RecapPeriod, today: LocalDate): string {
  return period.kind === 'weekly'
    ? `${formatShortDate(period.start, today)} to ${formatShortDate(period.end, today)}`
    : formatMonth(monthOf(period.start));
}

/** What the totals are compared with. A month still running is compared with the same days. */
export function comparedWith(period: RecapPeriod): string {
  if (period.kind === 'weekly') return 'the week before';
  return period.end < lastDayOfMonth(monthOf(period.start))
    ? 'the same days last month'
    : 'the month before';
}

export interface SpendingBar {
  back: number;
  label: string;
  value: MinorUnits;
}

/**
 * Spending per week or month for the chart, oldest first. The bars come in
 * pages of six, so stepping back through them does not move the others.
 */
export function spendingBars(
  data: Pick<FinanceDataset, 'transactions' | 'fxRates'>,
  ctx: TreatmentContext,
  options: { kind: Recap['kind']; back: number; today: LocalDate; currency: CurrencyCode },
): SpendingBar[] {
  const { kind, back, today, currency } = options;
  const newest = Math.floor(back / BARS) * BARS;
  const steps = Array.from({ length: BARS }, (_, i) => newest + BARS - 1 - i);
  const periods = steps.map((s) => periodAt(kind, s, today));
  // Look only at the days the bars cover, once.
  const from = periods[0]!.start;
  const to = periods[BARS - 1]!.end;
  const recent = data.transactions.filter((t) => {
    const { date } = countsUnder(t, ctx);
    return date >= from && date <= to;
  });
  return periods.map((p, i) => ({
    back: steps[i]!,
    label: kind === 'weekly' ? formatShortDate(p.start, today) : formatMonthShort(monthOf(p.start)),
    value: summarizeSpending(recent, ctx, {
      from: p.start,
      to: p.end,
      currency,
      rates: data.fxRates,
    }).spending,
  }));
}
