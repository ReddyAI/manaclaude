import type { DashboardGoal } from '@manaclaude/shared';
import type { IconName } from '../../design/components/Icon';

/**
 * The dashboard's cards and the order the first-run survey gives them.
 *
 * Each layout has its usual order. The survey's answers pull the cards that
 * serve them to the top, in the order the answers were picked; every other
 * card keeps its usual order after them. No answers means the usual order.
 */

export type DashboardCardId =
  | 'netWorth'
  | 'spending'
  | 'budget'
  | 'review'
  | 'alerts'
  | 'ask'
  | 'cashFlow'
  | 'upcoming'
  | 'recent'
  /** Safe-to-spend layout: the "Bills still due" and "To review" pair. */
  | 'billsAndReview';

/** Widget grid, usual order. On wide screens the first two make the left column. */
export const WIDGET_CARDS: readonly DashboardCardId[] = [
  'netWorth',
  'spending',
  'budget',
  'review',
  'alerts',
  'ask',
  'cashFlow',
  'upcoming',
  'recent',
];

/** Safe-to-spend layout, usual order of the cards under the big number (which stays first). */
export const SAFE_TO_SPEND_CARDS: readonly DashboardCardId[] = [
  'billsAndReview',
  'alerts',
  'ask',
  'cashFlow',
  'spending',
];

/** The cards that serve each answer, most useful first. */
export const GOAL_CARDS: Record<DashboardGoal, readonly DashboardCardId[]> = {
  track_spending: ['spending', 'recent', 'review', 'cashFlow'],
  budget: ['budget', 'billsAndReview', 'spending'],
  bills: ['upcoming', 'billsAndReview', 'alerts'],
  net_worth: ['netWorth', 'cashFlow'],
  save_goals: ['cashFlow', 'netWorth'],
  pay_debt: ['netWorth', 'upcoming', 'billsAndReview'],
};

export interface GoalChoice {
  id: DashboardGoal;
  label: string;
  icon: IconName;
}

/** The survey's choices, in the order shown. */
export const GOAL_CHOICES: readonly GoalChoice[] = [
  { id: 'track_spending', label: 'Track spending', icon: 'chart-pie' },
  { id: 'budget', label: 'Stick to a budget', icon: 'wallet' },
  { id: 'bills', label: 'Cancel subscriptions and bills', icon: 'repeat' },
  { id: 'net_worth', label: 'Grow net worth and investments', icon: 'trending-up' },
  { id: 'save_goals', label: 'Save for goals', icon: 'piggy-bank' },
  { id: 'pay_debt', label: 'Pay off debt', icon: 'credit-card' },
];

export const GOAL_LABEL: Record<DashboardGoal, string> = Object.fromEntries(
  GOAL_CHOICES.map((c) => [c.id, c.label]),
) as Record<DashboardGoal, string>;

/** `base` reordered by the answers: the cards they name first, the rest in `base` order. */
export function orderCards(
  base: readonly DashboardCardId[],
  goals: readonly DashboardGoal[] | undefined,
): DashboardCardId[] {
  const chosen: DashboardCardId[] = [];
  for (const goal of goals ?? []) {
    for (const card of GOAL_CARDS[goal] ?? []) {
      if (base.includes(card) && !chosen.includes(card)) chosen.push(card);
    }
  }
  return [...chosen, ...base.filter((c) => !chosen.includes(c))];
}

/**
 * The widget grid's two columns on wide screens: the first two cards on the
 * left, the rest on the right (the usual order gives net worth and spending
 * on the left, as before). On phones the columns stack, so the order holds.
 */
export function splitColumns(
  order: readonly DashboardCardId[],
): [DashboardCardId[], DashboardCardId[]] {
  return [order.slice(0, 2), order.slice(2)];
}
