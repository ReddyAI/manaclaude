import {
  formatMoney,
  formatMonth,
  type BudgetMonthResult,
  type CurrencyCode,
  type FlexMoney,
  type MinorUnits,
  type YearMonth,
} from '@manaclaude/shared';

/**
 * "$1,240 of $1,900 spent, 7 days to go", or with a day's share of what is
 * left, "about $94 a day for 7 days".
 */
export function spentText(
  { spent, of, left }: { spent: MinorUnits; of: MinorUnits; left: MinorUnits },
  /** Today included. 0 in any month but this one. */
  daysLeft: number,
  currency: CurrencyCode,
  perDay = true,
): string {
  const money = (v: MinorUnits) => formatMoney(v, currency, { cents: 'never' });
  const spentOf = `${money(spent)} of ${money(of)} spent`;
  if (daysLeft === 0) return spentOf;
  if (daysLeft === 1) return `${spentOf}, last day`;
  return perDay && left > 0
    ? `${spentOf}, about ${money(Math.floor(left / daysLeft))} a day for ${daysLeft} days`
    : `${spentOf}, ${daysLeft} days to go`;
}

export interface Headline {
  label: string;
  left: MinorUnits;
  caption: string;
}

/**
 * The number at the top of Budgets and of Home, so the two never differ: what
 * is left of all budgets, or in Flex mode of the flexible ones only. A day's
 * share is given in Flex mode alone: elsewhere bills still have to come out.
 */
export function headline(
  budget: Pick<BudgetMonthResult, 'totalBudgeted' | 'totalSpent'>,
  flex: FlexMoney | null,
  month: YearMonth,
  daysLeft: number,
  currency: CurrencyCode,
): Headline {
  const name = formatMonth(month).split(' ')[0];
  if (flex) {
    const { spent, budgeted: of, left } = flex;
    return {
      label: left < 0 ? `Over your flexible money in ${name}` : `Flexible money left in ${name}`,
      left,
      caption: spentText({ spent, of, left }, daysLeft, currency),
    };
  }
  const { totalSpent: spent, totalBudgeted: of } = budget;
  return {
    label: spent > of ? `Over budget in ${name}` : `Left to spend in ${name}`,
    left: of - spent,
    caption: spentText({ spent, of, left: of - spent }, daysLeft, currency, false),
  };
}
