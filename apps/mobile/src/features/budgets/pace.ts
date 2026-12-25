import type { BudgetMonthResult } from '@manaclaude/shared';
import type { MonthSpending } from '../../data/metrics';
import type { Pace } from '../../design/components/Controls';

/** Spending this far above the usual for the day still counts as on pace. */
const USUAL_SLACK = 1.1;

/**
 * How this month is going, for the chart on Home and the bar on Budgets, so
 * the two never disagree. "The usual" is an even share of the budget or what
 * last month had reached by this day, whichever is higher: rent on the 1st is
 * no alarm. Over means past the whole budget.
 */
export function spendingPace(
  spending: Pick<MonthSpending, 'summary' | 'dayOfMonth' | 'daysInMonth' | 'lastMonthToDate'>,
  budget: Pick<BudgetMonthResult, 'totalBudgeted' | 'totalSpent'>,
): Pace {
  if (budget.totalBudgeted > 0 && budget.totalSpent > budget.totalBudgeted) return 'over';
  const even = budget.totalBudgeted * (spending.dayOfMonth / spending.daysInMonth);
  const usual = Math.max(even, spending.lastMonthToDate);
  return usual > 0 && spending.summary.spending > usual * USUAL_SLACK ? 'ahead' : 'under';
}
