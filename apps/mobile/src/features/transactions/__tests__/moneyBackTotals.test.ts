import {
  buildRecap,
  monthlyPeriod,
  monthPlan,
  summarizeSpending,
  type FinanceDataset,
  type MoneyBack,
  type MoneyPolicies,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { monthSpending } from '../../../data/metrics';
import { buildLookups } from '../../../data/selectors';
import { budgetForMonth } from '../../budgets/useBudgetData';
import { spendingBars } from '../../recaps/periods';
import { partsBy } from '../../reports/breakdown';
import { categoryByMonth } from '../../reports/category';
import { countedTransactions } from '../../reports/counted';
import { monthSums } from '../../reports/months';
import { dayTotal } from '../dayTotal';
import { findTransactions, noFilter } from '../filters';
import { summarizeView } from '../viewSummary';

/**
 * Money that came back has to be nowhere twice and nowhere forgotten. So every
 * place in the app that adds up is asked the same about two sets of data: one
 * where $10.00 came back for a $60.00 purchase the month before, and one where
 * the purchase simply cost $50.00. All data is invented.
 */

const today = '2026-11-05';
const base = createSampleData();
const model = base.transactions.find(
  (t) => t.accountId === 'acc_card_cashback' && t.kind === 'regular' && !t.isSplitParent,
)!;
const entry = (id: string, over: Partial<Transaction>): Transaction => ({
  ...model,
  id,
  originalAmount: over.amount ?? model.amount,
  originalCurrency: 'USD',
  currency: 'USD',
  name: 'Corner Market',
  rawName: 'CORNER MARKET 12',
  merchantId: null,
  categoryId: 'cat_groceries',
  categorySource: 'user',
  aiCategoryConfidence: null,
  pending: false,
  excluded: false,
  reviewed: true,
  tagIds: [],
  receiptId: null,
  transferLinkId: null,
  recurringId: null,
  splitParentId: null,
  isSplitParent: false,
  ...over,
});
const link = (over: Partial<MoneyBack> = {}): MoneyBack => ({
  id: 'mb_1',
  purchaseId: 'buy',
  creditId: 'credit',
  kind: 'offer',
  status: 'confirmed',
  amount: 10_00,
  currency: 'USD',
  matchScore: null,
  matchedBy: 'user',
  createdAt: '2026-11-03T12:00:00.000Z',
  updatedAt: '2026-11-03T12:00:00.000Z',
  ...over,
});
const withEntries = (added: Transaction[], moneyBack: MoneyBack[] = []): FinanceDataset => ({
  ...base,
  transactions: [...base.transactions, ...added].sort((a, b) => b.date.localeCompare(a.date)),
  moneyBack,
});
const credit = entry('credit', {
  amount: 10_00,
  date: '2026-11-03',
  categoryId: null,
  name: 'Corner Market offer',
});

/** Every number the app shows about October and November, from the place that shows it. */
function everywhere(data: FinanceDataset, policies: Partial<MoneyPolicies> = {}) {
  const lookups = buildLookups(data, { ...data.settings.moneyPolicies, ...policies });
  const ctx = lookups.treatment;
  const months = ['2026-10', '2026-11'] as const;
  const dates = { '2026-10': ['2026-10-01', '2026-10-31'], '2026-11': ['2026-11-01', today] };
  const sums = monthSums(data, ctx, 'USD');
  const home = monthSpending(data, ctx, 'USD', today);
  return {
    home: [
      home.summary.spending,
      home.summary.income,
      home.cumulative,
      home.lastMonthCumulative,
      home.lastMonthToDate,
    ],
    recapBars: spendingBars(data, ctx, { kind: 'monthly', back: 0, today, currency: 'USD' }),
    months: months.map((month) => {
      const [from, to] = dates[month] as [string, string];
      const counted = countedTransactions(data, ctx, { from, to, currency: 'USD' });
      const of = (side: 'income' | 'spending') =>
        counted.filter((c) => c.side === side).reduce((s, c) => s + c.amount, 0);
      const summary = summarizeSpending(data.transactions, ctx, {
        from,
        to,
        currency: 'USD',
        rates: data.fxRates,
      });
      const m = sums.get(month)!;
      const budget = budgetForMonth(data, ctx, month, 'USD', today);
      const filter = { ...noFilter(), from, to, period: null };
      const list = summarizeView(
        findTransactions(data, lookups, filter, today).counted,
        data,
        lookups,
        'USD',
      );
      const days = Array.from({ length: Number(to.slice(8)) }, (_, i) =>
        dayTotal(data, ctx, `${month}-${String(i + 1).padStart(2, '0')}`, 'USD'),
      ).reduce((s, d) => s + d, 0);
      return {
        report: [m.income, m.spending],
        list: [of('income'), of('spending')],
        summary: [summary.income, summary.spending],
        groceries: [
          m.spendingBy.get('cat_groceries'),
          summary.byCategory.cat_groceries,
          categoryByMonth(data, ctx, {
            categoryId: 'cat_groceries',
            side: 'spending',
            currency: 'USD',
          }).get(month),
          budget.lines.find((l) => l.categoryId === 'cat_groceries')?.spent,
        ],
        accounts: partsBy('account', 'spending', counted, null, lookups, data.tags).reduce(
          (sum, p) => sum + p.amount,
          0,
        ),
        net: [days, m.income - m.spending],
        spending: list.spending,
        income: list.income,
      };
    }),
  };
}
const buy = entry('buy', { amount: -60_00, date: '2026-10-28' });

describe('every total agrees on what a purchase cost', () => {
  it('counts $10.00 back on $60.00 as a purchase of $50.00, in its own month', () => {
    const linked = everywhere(withEntries([buy, credit], [link()]));
    const plain = everywhere(withEntries([{ ...buy, amount: -50_00, originalAmount: -50_00 }]));
    expect(linked).toEqual(plain);
    // The same answer within a month, whichever place gives it.
    for (const m of linked.months) {
      expect(m.list).toEqual(m.report);
      expect(m.summary).toEqual(m.report);
      expect(new Set(m.groceries).size).toBe(1);
      expect(m.net[0]).toBe(m.net[1]);
      expect([m.income, m.spending]).toEqual(m.report);
      expect(m.accounts).toBe(m.spending);
    }
  });

  it('does so where a category never goes below zero', () => {
    const linked = everywhere(withEntries([buy, credit], [link()]), { categoryFloor: 'zero' });
    const plain = everywhere(withEntries([{ ...buy, amount: -50_00, originalAmount: -50_00 }]), {
      categoryFloor: 'zero',
    });
    expect(linked).toEqual(plain);
  });

  it('changes nothing while the money is only expected or only suggested', () => {
    const plain = everywhere(withEntries([buy]));
    expect(everywhere(withEntries([buy], [link({ creditId: null, status: 'expected' })]))).toEqual(
      plain,
    );
    const asked = everywhere(withEntries([buy, credit], [link({ status: 'suggested' })]));
    expect(asked).toEqual(everywhere(withEntries([buy, credit])));
  });

  it('takes it off the biggest line of a split purchase, and off no other category', () => {
    const lines = [
      entry('buy_1', { amount: -45_00, date: buy.date, splitParentId: 'buy' }),
      entry('buy_2', {
        amount: -15_00,
        date: buy.date,
        splitParentId: 'buy',
        categoryId: 'cat_household',
      }),
    ];
    const whole = { ...buy, isSplitParent: true };
    const linked = everywhere(withEntries([whole, ...lines, credit], [link()]));
    const plain = everywhere(
      withEntries([{ ...whole, amount: -50_00 }, { ...lines[0]!, amount: -35_00 }, lines[1]!]),
    );
    expect(linked).toEqual(plain);
  });

  it('counts cash back you took out as nothing at all', () => {
    const out = link({ purchaseId: null, kind: 'cash_back' });
    expect(everywhere(withEntries([buy, credit], [out]))).toEqual(everywhere(withEntries([buy])));
  });

  it('agrees in the recap, and in the plan for the month', () => {
    const read = (data: FinanceDataset, month: '2026-10' | '2026-11') => {
      const { treatment, shared } = buildLookups(data);
      const recap = buildRecap(data, {
        period: monthlyPeriod(month, today),
        currency: 'USD',
        ctx: treatment,
        now: new Date('2026-11-05T12:00:00.000Z'),
      });
      const plan = monthPlan({
        month,
        today,
        currency: 'USD',
        rates: data.fxRates,
        items: [],
        charges: new Map(),
        transactions: data.transactions,
        treatment,
        shared,
        savings: null,
      });
      return { recap, plan };
    };
    const linked = withEntries([buy, credit], [link()]);
    const plain = withEntries([{ ...buy, amount: -50_00, originalAmount: -50_00 }]);
    expect(read(linked, '2026-10')).toEqual(read(plain, '2026-10'));
    expect(read(linked, '2026-11')).toEqual(read(plain, '2026-11'));
    expect(read(linked, '2026-10').plan.spent).toBe(
      read(withEntries([buy]), '2026-10').plan.spent - 10_00,
    );
  });
});
