import {
  convertAmount,
  firstDayOfMonth,
  lastDayOfMonth,
  moneyBackLine,
  reportTreatment,
  summarizeSpending,
  UNCATEGORIZED,
  type Category,
  type CategoryGroup,
  type ColorSlot,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type MinorUnits,
  type Transaction,
  type TreatmentContext,
  type YearMonth,
} from '@manaclaude/shared';

/**
 * The cash-flow report: income and spending for a period, by category and
 * category group, and per month. Totals come from summarizeSpending, so
 * transfers, card payments, split parents, excluded transactions and the
 * money policies count exactly as on the dashboard and in budgets. Income by
 * category is the same walk over reportTreatment, split by category.
 */

export interface CashFlowMonth {
  month: YearMonth;
  income: MinorUnits;
  spending: MinorUnits;
}

export interface CashFlowReport {
  from: LocalDate;
  to: LocalDate;
  currency: CurrencyCode;
  income: MinorUnits;
  spending: MinorUnits;
  /** income - spending */
  net: MinorUnits;
  /** net / income, or null with no income. */
  savingsRate: number | null;
  /** Income per category id ("uncategorized" for none). */
  incomeByCategory: Record<Id, MinorUnits>;
  /** Spending per category id, as summarizeSpending gives it. */
  spendingByCategory: Record<Id, MinorUnits>;
  months: CashFlowMonth[];
  /** Transactions that counted. */
  counted: number;
  /** Transactions left out for want of an exchange rate. */
  missingRate: number;
}

export function buildCashFlow(
  data: Pick<FinanceDataset, 'transactions' | 'fxRates'>,
  ctx: TreatmentContext,
  options: { from: LocalDate; to: LocalDate; months: readonly YearMonth[]; currency: CurrencyCode },
): CashFlowReport {
  const { from, to, currency } = options;
  const base = { currency, rates: data.fxRates };
  const summary = summarizeSpending(data.transactions, ctx, { ...base, from, to });
  const incomeByCategory: Record<Id, MinorUnits> = {};
  for (const txn of data.transactions) {
    if (txn.date < from || txn.date > to) continue;
    if (reportTreatment(txn, ctx).kind !== 'income') continue;
    const converted = convertAmount(txn.amount, txn.currency, currency, data.fxRates, {
      mode: 'on',
      date: txn.date,
    });
    if (converted === null) continue;
    const key = txn.categoryId ?? UNCATEGORIZED;
    incomeByCategory[key] = (incomeByCategory[key] ?? 0) + converted;
  }
  const months = options.months.map((month) => {
    const mFrom = firstDayOfMonth(month) < from ? from : firstDayOfMonth(month);
    const mTo = lastDayOfMonth(month) > to ? to : lastDayOfMonth(month);
    const s = summarizeSpending(data.transactions, ctx, { ...base, from: mFrom, to: mTo });
    return { month, income: s.income, spending: s.spending };
  });
  return {
    from,
    to,
    currency,
    income: summary.income,
    spending: summary.spending,
    net: summary.net,
    savingsRate: summary.income > 0 ? summary.net / summary.income : null,
    incomeByCategory,
    spendingByCategory: summary.byCategory,
    months,
    counted: summary.counted,
    missingRate: summary.missingRate,
  };
}

// ---------------------------------------------------------------------------
// Breakdown by group and category
// ---------------------------------------------------------------------------

export interface BreakdownCategory {
  categoryId: Id;
  name: string;
  amount: MinorUnits;
  /** Share of the side's total (0..1), or null when the total isn't positive. */
  share: number | null;
  color: ColorSlot;
  icon: Category['icon'];
}

export interface BreakdownGroup {
  groupId: Id;
  name: string;
  amount: MinorUnits;
  share: number | null;
  /** The colour of the group's biggest category. */
  color: ColorSlot;
  categories: BreakdownCategory[];
}

export const UNCATEGORIZED_GROUP = 'group_uncategorized';

/**
 * Amounts per category, grouped by category group, biggest first. Zero
 * amounts are dropped. Share is of `total`.
 */
export function breakdownByGroup(
  byCategory: Readonly<Record<Id, MinorUnits>>,
  total: MinorUnits,
  categoriesById: ReadonlyMap<Id, Category>,
  groups: readonly CategoryGroup[],
): BreakdownGroup[] {
  const groupsById = new Map(groups.map((g) => [g.id, g]));
  const share = (v: number) => (total > 0 ? v / total : null);
  const out = new Map<Id, BreakdownGroup>();
  for (const [categoryId, amount] of Object.entries(byCategory)) {
    if (amount === 0) continue;
    const cat = categoriesById.get(categoryId);
    const group = cat ? groupsById.get(cat.groupId) : undefined;
    const groupId = group?.id ?? UNCATEGORIZED_GROUP;
    let g = out.get(groupId);
    if (!g) {
      g = {
        groupId,
        name: group?.name ?? (cat ? 'Other' : 'Uncategorized'),
        amount: 0,
        share: null,
        color: 'c12',
        categories: [],
      };
      out.set(groupId, g);
    }
    g.amount += amount;
    g.categories.push({
      categoryId,
      name: cat?.name ?? 'Uncategorized',
      amount,
      share: share(amount),
      color: cat?.color ?? 'c12',
      icon: cat?.icon ?? 'circle',
    });
  }
  const list = [...out.values()];
  for (const g of list) {
    g.categories.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
    g.share = share(g.amount);
    g.color = g.categories[0]?.color ?? 'c12';
  }
  return list.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// What the flow chart shows
// ---------------------------------------------------------------------------

/** One box on a side of the flow chart. `color` is a slot or a role the screen resolves. */
export interface FlowItem {
  key: string;
  label: string;
  value: MinorUnits;
  color: ColorSlot | 'other' | 'saved' | 'overspent';
  /** The category behind a box, when there is exactly one. */
  categoryId?: Id;
}

export interface FlowData {
  /** Income sources, plus "From savings" when spending was more than income. */
  sources: FlowItem[];
  /** Spending groups, plus "Saved" when income was more than spending. */
  uses: FlowItem[];
  /** The middle box: the larger of the two sides. */
  total: MinorUnits;
}

/** The `limit` biggest positive items, the rest folded into one "Other" item. */
export function topWithOther(items: readonly FlowItem[], limit: number, otherKey: string) {
  const positive = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  if (positive.length <= limit) return positive;
  const keep = positive.slice(0, Math.max(1, limit - 1));
  const rest = positive.slice(keep.length);
  return [
    ...keep,
    {
      key: otherKey,
      label: `Other (${rest.length})`,
      value: rest.reduce((s, i) => s + i.value, 0),
      color: 'other' as const,
    },
  ];
}

/**
 * The flow chart's boxes: income categories on the left, spending groups on
 * the right, both cut to `limit` boxes. Groups whose refunds outweigh their
 * spending are left off the chart (the list below it still shows them), so
 * the chart's "Saved" can differ from net savings by those refunds.
 */
export function flowData(
  incomeByCategory: Readonly<Record<Id, MinorUnits>>,
  spendingGroups: readonly BreakdownGroup[],
  categoriesById: ReadonlyMap<Id, Category>,
  limit: number,
): FlowData {
  const sources = topWithOther(
    Object.entries(incomeByCategory).map(([id, value]) => {
      const cat = categoriesById.get(id);
      return {
        key: `in:${id}`,
        label: cat?.name ?? 'Uncategorized',
        value,
        color: cat?.color ?? 'c12',
        categoryId: id,
      };
    }),
    limit,
    'in:other',
  );
  const uses = topWithOther(
    spendingGroups.map((g) => ({
      key: `out:${g.groupId}`,
      label: g.name,
      value: g.amount,
      color: g.color,
      categoryId: g.categories.length === 1 ? g.categories[0]?.categoryId : undefined,
    })),
    limit,
    'out:other',
  );
  const income = sources.reduce((s, i) => s + i.value, 0);
  const spent = uses.reduce((s, i) => s + i.value, 0);
  if (income > spent) {
    uses.push({ key: 'out:saved', label: 'Saved', value: income - spent, color: 'saved' });
  } else if (spent > income) {
    sources.push({
      key: 'in:savings',
      label: 'From savings',
      value: spent - income,
      color: 'overspent',
    });
  }
  return { sources, uses, total: Math.max(income, spent) };
}

/**
 * The transactions behind one category's amount in the report: the same
 * treatment, date range and currency rule as buildCashFlow. Newest first.
 * What came back for a purchase is on the row of that purchase.
 */
export function transactionsForCategory(
  data: Pick<FinanceDataset, 'transactions' | 'fxRates'>,
  ctx: TreatmentContext,
  options: {
    from: LocalDate;
    to: LocalDate;
    categoryId: Id;
    side: 'income' | 'spending';
    currency: CurrencyCode;
  },
): Transaction[] {
  return data.transactions
    .filter(
      (t) =>
        t.date >= options.from &&
        t.date <= options.to &&
        !moneyBackLine(t, ctx) &&
        (t.categoryId ?? UNCATEGORIZED) === options.categoryId &&
        reportTreatment(t, ctx).kind === options.side &&
        convertAmount(t.amount, t.currency, options.currency, data.fxRates, {
          mode: 'on',
          date: t.date,
        }) !== null,
    )
    .sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)));
}
