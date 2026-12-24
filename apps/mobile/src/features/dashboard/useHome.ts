import { useMemo } from 'react';
import {
  addDays,
  upcomingCharges,
  type BudgetMonthResult,
  type CurrencyCode,
  type LocalDate,
  type MinorUnits,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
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
import { useFinance } from '../../data/store';
import { budgetForMonth } from '../budgets/useBudgetData';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { homeLeftOutText } from '../networth/leftOut';
import { isListed } from '../transactions/display';
import { buildReviewQueue, type ReviewItem } from '../transactions/reviewQueue';
import { useSkippedReviews } from '../transactions/reviewSkips';

/** How far ahead "Coming up" looks. */
const UPCOMING_DAYS = 14;
const RECENT_ROWS = 6;

export interface UpcomingCharge {
  item: RecurringItem;
  date: LocalDate;
}

export interface HomeNumbers {
  today: LocalDate;
  currency: CurrencyCode;
  spending: MonthSpending;
  budget: BudgetMonthResult;
  /** Budgets minus spending, before bills still due. */
  leftToSpend: MinorUnits;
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
  /** What `upcoming` takes out, income left aside. */
  upcomingTotal: MinorUnits;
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
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const skipped = useSkippedReviews();
  const currency = display.reportCurrency;

  const queue = useMemo(
    () => buildReviewQueue(data.transactions, lookups, skipped),
    [data.transactions, lookups, skipped],
  );

  const recent = useMemo(
    () => data.transactions.filter((t) => isListed(t, lookups)).slice(0, RECENT_ROWS),
    [data.transactions, lookups],
  );

  const computed = useMemo((): HomeNumbers => {
    const spending = monthSpending(data, lookups.treatment, currency, today);
    const budget = budgetForMonth(data, lookups.treatment, spending.month, currency, today);
    const netWorth = currentNetWorth(data, currency);
    const history = netWorthHistory(data, currency);
    const monthAgo = history.find((p) => p.date >= addDays(today, -30));
    // Weekly charges count every time they fall due, like on Recurring.
    const cost = (list: readonly UpcomingCharge[]) =>
      list.reduce(
        (s, u) =>
          u.item.expectedAmount < 0 && u.item.kind !== 'transfer'
            ? s + (display.convert(-u.item.expectedAmount, u.item.currency, currency) ?? 0)
            : s,
        0,
      );
    const upcoming = upcomingCharges(data.recurring, today, UPCOMING_DAYS);
    const billsLeft = cost(
      upcomingCharges(data.recurring, today, spending.daysInMonth - spending.dayOfMonth),
    );
    const leftToSpend = budget.totalBudgeted - budget.totalSpent;
    return {
      today,
      currency,
      spending,
      budget,
      leftToSpend,
      billsLeft,
      safeToSpend: leftToSpend - billsLeft,
      daysLeft: spending.daysInMonth - spending.dayOfMonth + 1,
      netWorth,
      history,
      netWorthChange: monthAgo ? netWorth.netWorth - monthAgo.value : 0,
      upcoming,
      upcomingTotal: cost(upcoming),
      netWorthLeftOut: homeLeftOutText(
        data.accounts.filter((a) => isBalanceUnknown(a) && !a.hidden),
        netWorth.noRate,
        currency,
      ),
    };
  }, [data, lookups, currency, today, display]);

  return { numbers: useSame(computed), queue, recent };
}
