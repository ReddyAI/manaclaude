import {
  addDays,
  asMine,
  assertMinorUnits,
  billCharges,
  billParts,
  billsNow,
  firstDayOfMonth,
  formatMoney,
  monthOf,
  monthPlan,
  NO_SHARING,
  sharedCosts,
  withMoneyBack,
  type Settings,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import {
  categoriesTable,
  recurringTable,
  tagsTable,
  transactionsTable,
  transferLinksTable,
} from '../db/tables';
import { loadRates } from '../fx/service';
import { loadCounting } from './counting';

const SHOWN = '(SELECT id FROM accounts WHERE hidden = 0)';
/** How far back a bill's earlier charges are read, to know what the bank calls it: a yearly one, and a bit. */
const NAMES_DAYS = 400;

/** This month's spending plan, worked out as on the app's Spending plan. */
export async function currentPlan(
  db: D1Database,
  settings: Settings,
  today: string,
  currency: string,
) {
  const month = monthOf(today);
  const from = firstDayOfMonth(month);
  const newestFirst = 'date DESC, id DESC';
  const [recurring, txns, earlier, categories, links, rates, tags] = await Promise.all([
    selectAll(
      db,
      recurringTable,
      `kind <> 'transfer' AND (account_id IS NULL OR account_id IN ${SHOWN})`,
    ),
    selectAll(
      db,
      transactionsTable,
      `date BETWEEN ? AND ? AND account_id IN ${SHOWN}`,
      [from, today],
      newestFirst,
    ),
    selectAll(
      db,
      transactionsTable,
      `recurring_id IS NOT NULL AND date BETWEEN ? AND ? AND account_id IN ${SHOWN}`,
      [addDays(from, -NAMES_DAYS), addDays(from, -1)],
      newestFirst,
    ),
    selectAll(db, categoriesTable),
    selectAll(db, transferLinksTable),
    loadRates(db),
    selectAll(db, tagsTable),
  ]);
  const known = [...txns, ...earlier];
  const charges = billCharges(recurring, known);
  const items = billsNow(recurring, charges);
  const shared = sharedCosts(known, tags);
  const { planning } = settings;
  const { ctx, credits } = await loadCounting(db, settings, categories, links);
  const plan = monthPlan({
    month,
    today,
    currency,
    rates,
    // A bill you always share costs you your part.
    items: asMine(
      items,
      billParts(items, (settings.sharing ?? NO_SHARING).rules, shared, known, today),
    ),
    charges,
    transactions: withMoneyBack(txns, credits, ctx),
    treatment: ctx,
    shared,
    savings: planning
      ? { amount: planning.monthlyContribution, currency: planning.currency }
      : null,
    costs: settings.plannedCosts,
    incomes: settings.plannedIncome,
  });
  const money = (minor: number) => ({
    minor: assertMinorUnits(minor),
    currency,
    formatted: formatMoney(minor, currency),
  });
  // Never give a figure that a missing exchange rate or an unknown income makes wrong.
  const complete = plan.missingRates.length === 0;
  const counted = plan.withoutRate === 0;
  const own = (minor: number) => (complete ? money(minor) : null);
  const canSpend = complete && counted && plan.income > 0;
  return {
    month,
    through: today,
    currency,
    income: complete && counted ? money(plan.income) : null,
    incomeFrom: plan.incomeSetIn
      ? ('set by hand' as const)
      : plan.hasPay
        ? ('what came in and the pay still to come' as const)
        : ('what came in so far; no regular pay is known' as const),
    received: counted ? money(plan.received) : null,
    payToCome: own(plan.payToCome),
    bills: own(plan.bills),
    billsPaid: own(plan.billsPaid),
    billsToCome: own(plan.billsToCome),
    setAsideForRareBills: own(plan.setAside),
    plannedCosts: own(plan.planned),
    savings: own(plan.savings),
    savingsSet: planning !== undefined,
    canSpend: canSpend ? money(plan.leftToSpend) : null,
    spentOutsideBills: counted ? money(plan.spent) : null,
    remaining: canSpend ? money(plan.remaining) : null,
    missingPlanningRates: plan.missingRates,
    transactionsWithoutRate: plan.withoutRate,
  };
}
