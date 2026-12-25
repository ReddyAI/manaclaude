import { useMemo } from 'react';
import {
  addDays,
  billParts,
  expectedCharges,
  NO_SHARING,
  type BudgetMonthResult,
  type CurrencyCode,
  type FlexMoney,
  type LocalDate,
  type MinorUnits,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { billsOf } from '../../data/bills';
import { debtsOf, openDebts, type OpenDebt } from '../../data/debts';
import {
  currentNetWorth,
  monthSpending,
  netWorthHistory,
  type MonthSpending,
  type NetWorthBreakdown,
  type SeriesPoint,
} from '../../data/metrics';
import { isBalanceUnknown } from '../../data/manualBalance';
import { useSame } from '../../data/memo';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { headline, type Headline } from '../budgets/headline';
import { budgetForMonth, flexForMonth } from '../budgets/useBudgetData';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { homeLeftOutText } from '../networth/leftOut';
import { useWorth } from '../passes/worth';
import { isListed } from '../transactions/display';
import { buildReviewQueue, type ReviewItem } from '../transactions/reviewQueue';
import { useSkippedReviews } from '../transactions/reviewSkips';

/** How far ahead "Coming up" looks. */
const UPCOMING_DAYS = 14;
const RECENT_ROWS = 6;

export interface UpcomingCharge {
  item: RecurringItem;
  date: LocalDate;
  /** Your part of a bill you always share; absent when all of it is yours. */
  mine?: MinorUnits;
}

export interface HomeNumbers {
  today: LocalDate;
  currency: CurrencyCode;
  spending: MonthSpending;
  budget: BudgetMonthResult;
  /** Flex mode's one number; null when it is off or no budget is flexible. */
  flex: FlexMoney | null;
  /** What is left of the budgets, or of the flexible money in Flex mode. */
  head: Headline;
  /** Bills and subscriptions that still fall due this month. */
  billsLeft: MinorUnits;
  safeToSpend: MinorUnits;
  /** Days left in the month, today included. */
  daysLeft: number;
  netWorth: NetWorthBreakdown;
  history: SeriesPoint[];
  /** Change against about 30 days ago; 0 with no history that old. */
  netWorthChange: MinorUnits;
  /** Which accounts net worth leaves out and why; null with none. */
  netWorthLeftOut: string | null;
  upcoming: UpcomingCharge[];
  /** What `upcoming` costs you, income left aside. */
  upcomingTotal: MinorUnits;
  /** Cards and loans to pay in the same days. Their purchases are spending already, so no total counts them. */
  debts: OpenDebt[];
}

export interface HomeData {
  /** Every number Home shows, in the report currency. The same object until one of them changes. */
  numbers: HomeNumbers;
  queue: ReviewItem[];
  recent: Transaction[];
}

/** What Home shows. Checking off a transaction changes the lists and leaves the numbers alone. */
export function useHome(): HomeData {
  const data = useFinance();
  const worth = useWorth();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const skipped = useSkippedReviews();
  const { sharing = NO_SHARING, flexBudgeting = false, debtTerms } = useSettings();
  const currency = display.reportCurrency;

  const queue = useMemo(
    () => buildReviewQueue(data.transactions, lookups, skipped, sharing),
    [data.transactions, lookups, skipped, sharing],
  );

  const recent = useMemo(
    () => data.transactions.filter((t) => isListed(t, lookups)).slice(0, RECENT_ROWS),
    [data.transactions, lookups],
  );

  const computed = useMemo((): HomeNumbers => {
    const spending = monthSpending(data, lookups.treatment, currency, today);
    const budget = budgetForMonth(data, lookups.treatment, spending.month, currency, today);
    const netWorth = currentNetWorth(worth, currency);
    const history = netWorthHistory(worth, currency);
    const monthAgo = history.find((p) => p.date >= addDays(today, -30));
    // Weekly charges count every time they fall due, like on Recurring. A shared bill costs you your part.
    const { items } = billsOf(data);
    const parts = billParts(items, sharing.rules, lookups.shared, data.transactions, today);
    const due = (days: number): UpcomingCharge[] =>
      expectedCharges(items, today, days).map((u) => {
        const mine = parts.get(u.item.id);
        return mine === undefined ? u : { ...u, mine };
      });
    const cost = (list: readonly UpcomingCharge[]) =>
      list.reduce(
        (s, u) =>
          u.item.expectedAmount < 0 && u.item.kind !== 'transfer'
            ? s +
              (display.convert(-(u.mine ?? u.item.expectedAmount), u.item.currency, currency) ?? 0)
            : s,
        0,
      );
    const upcoming = due(UPCOMING_DAYS);
    const billsLeft = cost(due(spending.daysInMonth - spending.dayOfMonth));
    const daysLeft = spending.daysInMonth - spending.dayOfMonth + 1;
    const flex =
      flexBudgeting && budget.lines.length > 0
        ? flexForMonth(data, lookups.treatment, spending.month, currency, today)
        : null;
    const head = headline(budget, flex, spending.month, daysLeft, currency);
    return {
      today,
      currency,
      spending,
      budget,
      flex,
      head,
      billsLeft,
      // Bills are not part of the flexible money, so there they take nothing from it.
      safeToSpend: flex ? flex.left : head.left - billsLeft,
      daysLeft,
      netWorth,
      history,
      netWorthChange: monthAgo ? netWorth.netWorth - monthAgo.value : 0,
      upcoming,
      upcomingTotal: cost(upcoming),
      debts: openDebts(debtsOf(data, lookups, debtTerms, today), today, UPCOMING_DAYS),
      netWorthLeftOut: homeLeftOutText(
        data.accounts.filter((a) => isBalanceUnknown(a) && !a.hidden),
        netWorth.noRate,
        currency,
      ),
    };
  }, [data, worth, lookups, sharing.rules, flexBudgeting, debtTerms, currency, today, display]);

  return { numbers: useSame(computed), queue, recent };
}
