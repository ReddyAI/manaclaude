import { addMonths, type LocalDate } from '@manaclaude/shared';
import type { NetWorthPoint } from '../../data/metrics';

/** How far back the Net worth page looks, for its chart and for what you own and owe. */
export const NET_WORTH_RANGES = ['1M', '3M', '6M', '1Y', 'All'] as const;
export type NetWorthRange = (typeof NET_WORTH_RANGES)[number];

const MONTHS: Record<Exclude<NetWorthRange, 'All'>, number> = {
  '1M': 1,
  '3M': 3,
  '6M': 6,
  '1Y': 12,
};

export const RANGE_TEXT: Record<Exclude<NetWorthRange, 'All'>, string> = {
  '1M': 'in a month',
  '3M': 'in 3 months',
  '6M': 'in 6 months',
  '1Y': 'in a year',
};

export function inRange(
  history: readonly NetWorthPoint[],
  range: NetWorthRange,
  today: LocalDate,
): readonly NetWorthPoint[] {
  if (range === 'All') return history;
  const from = addMonths(today, -MONTHS[range]);
  return history.filter((p) => p.date >= from);
}
