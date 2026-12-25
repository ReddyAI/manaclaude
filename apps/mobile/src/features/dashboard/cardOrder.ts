import type { DashboardGoal } from '@manaclaude/shared';
import type { IconName } from '../../design/components/Icon';

/**
 * The cards on Home and the order the first-run survey gives them.
 *
 * The number at the top (left to spend, with the spending chart) never moves.
 * Under it each layout has its usual order. The survey's answers pull the
 * cards that serve them to the top, in the order the answers were picked;
 * every other card keeps its usual order after them.
 */

export type DashboardCardId =
  | 'alerts'
  | 'review'
  | 'upcoming'
  /** Who owes what of the costs you share. */
  | 'shared'
  | 'budget'
  | 'netWorth'
  | 'cashFlow'
  | 'recent'
  /** Safe-to-spend layout: this month's spending against last month's. */
  | 'spending'
  /** Safe-to-spend layout: the "Bills still due" and "To review" pair. */
  | 'billsAndReview';

/** Widgets layout, usual order: what needs you first, then how things stand. */
export const WIDGET_CARDS: readonly DashboardCardId[] = [
  'alerts',
  'review',
  'upcoming',
  'shared',
  'budget',
  'netWorth',
  'cashFlow',
  'recent',
];

/** Safe-to-spend layout, usual order of the cards under the big number. */
export const SAFE_TO_SPEND_CARDS: readonly DashboardCardId[] = [
  'billsAndReview',
  'alerts',
  'shared',
  'spending',
  'cashFlow',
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

/** Cards made of transactions: they go in the wide column, under the chart. */
const WIDE_COLUMN: readonly DashboardCardId[] = ['alerts', 'review', 'recent', 'spending'];

/**
 * Two columns on wide screens: transaction lists under the chart in the wide
 * one, the rest beside it. Each column keeps the order it was given.
 */
export function splitColumns(
  order: readonly DashboardCardId[],
): [DashboardCardId[], DashboardCardId[]] {
  return [
    order.filter((c) => WIDE_COLUMN.includes(c)),
    order.filter((c) => !WIDE_COLUMN.includes(c)),
  ];
}
