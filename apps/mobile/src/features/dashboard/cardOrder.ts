import type { ColorSlot, DashboardGoal, HomeCards, Settings } from '@manaclaude/shared';
import type { IconName } from '../../design/components/Icon';

/**
 * The cards on Home and their order.
 *
 * The number at the top (left to spend, with the spending chart) never moves.
 * Under it each layout has its usual cards. The survey's answers pull the
 * cards that serve them to the top, in the order the answers were picked;
 * every other card keeps its usual order after them. Once you arrange the
 * cards yourself, yours is the order, in both layouts.
 */

export type DashboardCardId =
  | 'alerts'
  /** Worth knowing: bills your balance can't cover, prices that went up. */
  | 'insights'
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
  'insights',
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
  'insights',
  'shared',
  'spending',
  'cashFlow',
];

/** What each card is called where you pick them, in the order offered. */
export const CARD_NAMES: Record<
  DashboardCardId,
  { label: string; about: string; icon: IconName; color: ColorSlot }
> = {
  alerts: {
    label: 'Alerts',
    about: 'Double or unusual charges, when there are any',
    icon: 'bell',
    color: 'c11',
  },
  review: {
    label: 'To review',
    about: 'The next transactions to check, one tap each',
    icon: 'check',
    color: 'c5',
  },
  upcoming: {
    label: 'Coming up',
    about: 'Bills and paydays in the next 14 days',
    icon: 'calendar',
    color: 'c4',
  },
  insights: {
    label: 'Insights',
    about: 'Low balances, prices that went up, unusual months',
    icon: 'lightbulb',
    color: 'c10',
  },
  shared: { label: 'Shared costs', about: 'Who owes what', icon: 'users', color: 'c6' },
  budget: {
    label: 'Budget',
    about: 'The budgets closest to their limit',
    icon: 'chart-pie',
    color: 'c12',
  },
  netWorth: {
    label: 'Net worth',
    about: 'What you own minus what you owe',
    icon: 'trending-up',
    color: 'c3',
  },
  cashFlow: {
    label: 'Cash flow',
    about: 'Money in and money out this month',
    icon: 'arrow-left-right',
    color: 'c1',
  },
  recent: { label: 'Recent', about: 'The latest transactions', icon: 'list', color: 'c7' },
  spending: {
    label: 'Spending this month',
    about: 'Day by day against last month',
    icon: 'chart-line',
    color: 'c8',
  },
  billsAndReview: {
    label: 'Bills due and to review',
    about: 'Two numbers side by side',
    icon: 'layout-dashboard',
    color: 'c9',
  },
};

const isCard = (id: string): id is DashboardCardId => Object.hasOwn(CARD_NAMES, id);

/** The cards that serve each answer, most useful first. */
export const GOAL_CARDS: Record<DashboardGoal, readonly DashboardCardId[]> = {
  track_spending: ['spending', 'recent', 'review', 'cashFlow'],
  budget: ['budget', 'billsAndReview', 'spending'],
  bills: ['upcoming', 'billsAndReview', 'insights', 'alerts'],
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
 * The cards under the number, top to bottom. `pressing` says an insight can't
 * wait (a bill the balance won't cover): the card then moves up to the alerts,
 * unless you gave the cards an order of your own.
 */
export function homeOrder(
  settings: Pick<Settings, 'dashboardLayout' | 'dashboardGoals' | 'homeCards'>,
  pressing = false,
): DashboardCardId[] {
  const base = settings.dashboardLayout === 'safe_to_spend' ? SAFE_TO_SPEND_CARDS : WIDGET_CARDS;
  const usual = orderCards(base, settings.dashboardGoals);
  const { order = [], hidden = [] } = settings.homeCards ?? {};
  // A card this version adds is in neither list: it goes where it usually is, after yours.
  const shown = (order.length > 0 ? [...new Set([...order, ...usual])] : usual).filter(
    (id): id is DashboardCardId => isCard(id) && !hidden.includes(id),
  );
  if (!pressing || order.length > 0 || !shown.includes('insights')) return shown;
  const rest = shown.filter((id) => id !== 'insights');
  const at = rest[0] === 'alerts' ? 1 : 0;
  return [...rest.slice(0, at), 'insights', ...rest.slice(at)];
}

/** The cards that are not on Home, in the order offered. */
export function otherCards(shown: readonly DashboardCardId[]): DashboardCardId[] {
  return Object.keys(CARD_NAMES)
    .filter(isCard)
    .filter((id) => !shown.includes(id));
}

/** The setting for this arrangement. Every other card is hidden by name. */
export function arrange(shown: readonly DashboardCardId[]): HomeCards {
  return { order: [...shown], hidden: otherCards(shown) };
}

/** Cards made of transactions: they go in the wide column, under the chart. */
const WIDE_COLUMN: readonly DashboardCardId[] = [
  'alerts',
  'insights',
  'review',
  'recent',
  'spending',
];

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
