import {
  addMonthsToMonth,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type MinorUnits,
  type TreatmentContext,
  type YearMonth,
} from '@manaclaude/shared';
import { monthSums } from './months';

/** Bars in the chart. Stepping back past the oldest one turns the page to the twelve before. */
export const MONTHS_SHOWN = 12;

export type Side = 'income' | 'spending';

/** The address of a category's page, for a month or for the dates of a report. */
export function categoryPath(
  categoryId: Id,
  options: { side?: Side; month?: YearMonth; from?: LocalDate; to?: LocalDate } = {},
): string {
  const query = new URLSearchParams({ id: categoryId });
  for (const [key, value] of Object.entries(options)) if (value) query.set(key, value);
  return `/reports/category?${query.toString()}`;
}

/** What one category came to in every month it has anything in. */
export function categoryByMonth(
  data: FinanceDataset,
  ctx: TreatmentContext,
  options: { categoryId: Id; side: Side; currency: CurrencyCode },
): ReadonlyMap<YearMonth, MinorUnits> {
  const out = new Map<YearMonth, MinorUnits>();
  for (const [month, sums] of monthSums(data, ctx, options.currency)) {
    const by = options.side === 'income' ? sums.incomeBy : sums.spendingBy;
    const amount = by.get(options.categoryId);
    if (amount !== undefined) out.set(month, amount);
  }
  return out;
}

/** The twelve months the chart shows while `month` is picked, oldest first. */
export function monthsAround(month: YearMonth, thisMonth: YearMonth): YearMonth[] {
  const [y, m] = month.split('-').map(Number);
  const [ty, tm] = thisMonth.split('-').map(Number);
  const back = Math.max(0, (ty! - y!) * 12 + (tm! - m!));
  const last = addMonthsToMonth(thisMonth, -Math.floor(back / MONTHS_SHOWN) * MONTHS_SHOWN);
  return Array.from({ length: MONTHS_SHOWN }, (_, i) =>
    addMonthsToMonth(last, i - (MONTHS_SHOWN - 1)),
  );
}

export interface UsualMonth {
  amount: MinorUnits;
  /** How many months it is the average of. */
  months: number;
}

/**
 * The average of the twelve full months before `month`, or of as many as the
 * history has. The first month of the history is left out when it may have
 * started part-way through. Null with fewer than two.
 */
export function usualMonth(
  byMonth: ReadonlyMap<YearMonth, MinorUnits>,
  month: YearMonth,
  oldest: YearMonth | null,
): UsualMonth | null {
  if (oldest === null) return null;
  let sum = 0;
  let months = 0;
  for (let i = 1; i <= 12; i += 1) {
    const m = addMonthsToMonth(month, -i);
    if (m <= oldest) break;
    sum += byMonth.get(m) ?? 0;
    months += 1;
  }
  return months < 2 ? null : { amount: Math.round(sum / months), months };
}

/** What the category came to from January up to a month. */
export function yearSoFar(
  byMonth: ReadonlyMap<YearMonth, MinorUnits>,
  until: YearMonth,
): MinorUnits {
  const year = until.slice(0, 4);
  let sum = 0;
  for (const [month, amount] of byMonth)
    if (month.startsWith(year) && month <= until) sum += amount;
  return sum;
}
