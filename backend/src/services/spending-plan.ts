import {
  asMine,
  assertMinorUnits,
  billParts,
  buildTreatmentContext,
  convertAmount,
  DEFAULT_PLANNING,
  firstDayOfMonth,
  formatMoney,
  monthOf,
  NO_SHARING,
  sharedCosts,
  spendingPlan,
  summarizeSpending,
  type Settings,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { categoriesTable, tagsTable, transactionsTable, transferLinksTable } from '../db/tables';
import { loadRates } from '../fx/service';
import { forecastItems } from './recurring-forecast';

/** Current monthly plan, using the same calculation as the Spending Plan screen. */
export async function currentPlan(
  db: D1Database,
  settings: Settings,
  today: string,
  currency: string,
) {
  const month = monthOf(today);
  const from = firstDayOfMonth(month);
  const [items, txns, categories, links, rates, tags] = await Promise.all([
    forecastItems(db),
    selectAll(
      db,
      transactionsTable,
      'date BETWEEN ? AND ? AND account_id IN (SELECT id FROM accounts WHERE hidden = 0)',
      [from, today],
    ),
    selectAll(db, categoriesTable),
    selectAll(db, transferLinksTable),
    loadRates(db),
    selectAll(db, tagsTable),
  ]);
  // A bill you always share costs you your part.
  const recurring = asMine(
    items,
    billParts(items, (settings.sharing ?? NO_SHARING).rules, sharedCosts(txns, tags), txns, today),
  );
  const summary = summarizeSpending(
    txns,
    buildTreatmentContext(settings.moneyPolicies, categories, links),
    { from, to: today, currency, rates },
  );
  const planning = settings.planning ?? DEFAULT_PLANNING;
  const savings =
    planning.monthlyContribution === 0
      ? 0
      : convertAmount(planning.monthlyContribution, planning.currency, currency, rates);
  const missing = new Set<string>();
  if (savings === null) missing.add(planning.currency);
  const plan = spendingPlan({
    recurring,
    savings: savings ?? 0,
    spentByCategory: summary.byCategory,
    convert: (value, source) => {
      const converted = convertAmount(value, source, currency, rates);
      if (converted === null) missing.add(source);
      return converted ?? 0;
    },
  });
  const money = (minor: number) => ({
    minor: assertMinorUnits(minor),
    currency,
    formatted: formatMoney(minor, currency),
  });
  // Never give a spendable figure with missing conversions, or without a known income.
  const known = missing.size === 0;
  const canEstimate = known && plan.income > 0;
  return {
    month,
    through: today,
    currency,
    savingsSource: settings.planning ? 'saved' : 'default',
    savings: savings === null ? null : money(savings),
    income: known ? money(plan.income) : null,
    bills: known ? money(plan.bills) : null,
    leftAfterBillsAndSavings: canEstimate ? money(plan.leftToSpend) : null,
    flexibleSpent: summary.missingRate ? null : money(plan.flexibleSpent),
    remaining: canEstimate && !summary.missingRate ? money(plan.remaining) : null,
    missingPlanningRates: [...missing].sort(),
    transactionsWithoutRate: summary.missingRate,
    billCategoryIds: plan.billCategoryIds,
  };
}
