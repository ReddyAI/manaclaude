import type { CurrencyCode, Id, LocalDate, MinorUnits, Money, YearMonth } from '../model/common';
import type { FxRate } from '../model/fx';
import type { RecurringItem } from '../model/recurring';
import type { PlannedCost } from '../model/settings';
import type { Transaction } from '../model/transaction';
import { daysBetween, firstDayOfMonth, lastDayOfMonth, monthOf } from '../dates/dates';
import { convertAmount, type RateQuery } from '../fx/convert';
import { summarizeSpending, type SpendingSummary } from '../policy/summary';
import {
  countsUnder,
  moneyBackPlace,
  reportTreatment,
  withMoneyBack,
  type TreatmentContext,
} from '../policy/treatment';
import { shopKey } from '../sharing/auto';
import type { SharedCosts } from '../sharing/ledger';
import type { BillCharges } from './bills';
import { LATE_FOR, monthlyEquivalent, PER_YEAR, scheduledDate } from './recurring';

/**
 * The spending plan of one month: what comes in, less bills, savings and costs
 * you know are coming, is what you can spend. It goes by the days that fall in
 * that month, so one with three paydays has the third. A bill that comes less
 * often than monthly takes a share of every month, and the month it lands in
 * is no worse than the others.
 */

export interface MonthPlanInput {
  month: YearMonth;
  today: LocalDate;
  currency: CurrencyCode;
  rates: readonly FxRate[];
  /** Bills and pay as they are now, a shared bill with your part as its amount (asMine). */
  items: readonly RecurringItem[];
  charges: BillCharges;
  /** At least those of the month. */
  transactions: readonly Transaction[];
  treatment: TreatmentContext;
  shared: Pick<SharedCosts, 'purchases'>;
  /** What you put away each month; null when you haven't said. */
  savings: Money | null;
  costs?: readonly PlannedCost[];
  /** Income you set yourself, by month. */
  incomes?: Readonly<Record<YearMonth, Money>>;
}

/** One bill's place in a month. */
export interface PlanBill {
  item: RecurringItem;
  /** What it takes from the month, paid or not. */
  amount: MinorUnits;
  paidOn: LocalDate[];
  dueOn: LocalDate[];
  /** It comes less often than monthly, so `amount` is a month's share of it. */
  rare: boolean;
}

export interface MonthPlan {
  month: YearMonth;
  currency: CurrencyCode;
  /** What the plan goes by: the amount you set, or all that came in and the pay still to come. */
  income: MinorUnits;
  received: MinorUnits;
  payToCome: MinorUnits;
  /** The month you set the income in use for; null when it is counted. */
  incomeSetIn: YearMonth | null;
  /** Regular pay came this month or is due in it. */
  hasPay: boolean;
  /** Bills and subscriptions that come at least monthly. */
  bills: MinorUnits;
  billsPaid: MinorUnits;
  billsToCome: MinorUnits;
  /** A month's share of the ones that come less often. */
  setAside: MinorUnits;
  /** Every bill in the two sums above: by day, then the rare ones, dearest first. */
  billList: PlanBill[];
  /** Planned costs of this month that aren't paid yet. */
  planned: MinorUnits;
  savings: MinorUnits;
  /** Income less all of the above. */
  leftToSpend: MinorUnits;
  /** Everything you spent this month that is no bill. */
  spent: MinorUnits;
  /** leftToSpend - spent. Below 0 more was spent than the plan had. */
  remaining: MinorUnits;
  /** Currencies of the plan's own amounts that have no exchange rate; those add 0. */
  missingRates: CurrencyCode[];
  /** Bills, pay and planned costs of the month that add 0 for want of a rate. */
  leftOut: { name: string; currency: CurrencyCode }[];
  /** Transactions left out for want of an exchange rate. */
  withoutRate: number;
}

const isBill = (item: Pick<RecurringItem, 'kind'>): boolean =>
  item.kind === 'bill' || item.kind === 'subscription';

/** Comes less often than once a month. */
const isRare = (item: Pick<RecurringItem, 'frequency'>): boolean => PER_YEAR[item.frequency] < 12;

/** Transactions that are no charge of a bill, for spending you can still do something about. */
export function withoutBills(
  transactions: readonly Transaction[],
  items: readonly RecurringItem[],
  charges: BillCharges,
): readonly Transaction[] {
  const tied = new Set<Id>();
  for (const item of items)
    if (isBill(item)) for (const t of charges.get(item.id) ?? []) tied.add(t.id);
  if (tied.size === 0) return transactions;
  return transactions.filter(
    (t) => !tied.has(t.id) && (t.splitParentId === null || !tied.has(t.splitParentId)),
  );
}

/**
 * The planned costs shown in a month, soonest first. One you haven't paid when
 * its month ends moves on with you into the current month.
 */
export function costsIn(
  costs: readonly PlannedCost[],
  month: YearMonth,
  today: LocalDate,
): PlannedCost[] {
  const now = monthOf(today);
  return costs
    .filter((c) => {
      const own = monthOf(c.date);
      return month === (!c.paid && own < now ? now : own);
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

/**
 * The month whose set income a month goes by. With regular pay known, only its
 * own. Without, the last one you set holds until you set another.
 */
export function incomeSetFor(
  month: YearMonth,
  incomes: Readonly<Record<YearMonth, Money>> | undefined,
  hasPay: boolean,
): YearMonth | null {
  if (!incomes) return null;
  if (incomes[month]) return month;
  if (hasPay) return null;
  const earlier = Object.keys(incomes).filter((m) => m < month);
  return earlier.sort().at(-1) ?? null;
}

/**
 * The days an item still falls due in a month. In the current one, a charge
 * that is late still counts; one so late that it must have stopped doesn't.
 */
function daysToCome(item: RecurringItem, month: YearMonth, today: LocalDate): LocalDate[] {
  const now = monthOf(today);
  const first = item.nextDueDate;
  if (month < now || item.status !== 'active' || first === null) return [];
  if (first < today && daysBetween(first, today) > LATE_FOR[item.frequency]) return [];
  const from = month === now ? today : firstDayOfMonth(month);
  const end = lastDayOfMonth(month);
  const days: LocalDate[] = [];
  let date = first;
  for (let n = 1; date <= end; n += 1) {
    if (date >= from || (month === now && n === 1)) days.push(date);
    date = scheduledDate(first, item.frequency, n, item.priceHistory);
  }
  return days;
}

export function monthPlan(input: MonthPlanInput): MonthPlan {
  const { month, today, currency, items, charges } = input;
  const missing = new Set<CurrencyCode>();
  const leftOut: MonthPlan['leftOut'] = [];
  const convert = (amount: MinorUnits, from: CurrencyCode, rate?: RateQuery): MinorUnits => {
    if (amount === 0) return 0;
    const value = convertAmount(amount, from, currency, input.rates, rate);
    if (value === null) missing.add(from);
    return value ?? 0;
  };
  const noteMissing = (of: { name: string; currency: CurrencyCode }) => {
    if (missing.has(of.currency)) leftOut.push({ name: of.name, currency: of.currency });
  };
  const from = firstDayOfMonth(month);
  const end = lastDayOfMonth(month);
  const to = end < today ? end : today;
  const back = new Map<Id, MinorUnits>();
  for (const t of input.transactions) {
    const purchaseId = moneyBackPlace(t, input.treatment)?.purchaseId;
    if (purchaseId && reportTreatment(t, input.treatment).reason === 'money_back')
      back.set(purchaseId, (back.get(purchaseId) ?? 0) + t.amount);
  }
  /** Your part of a bill's charge, less what came back for it. */
  const costOf = (t: Transaction): MinorUnits =>
    (input.shared.purchases.get(t.id)?.mine ?? [t]).reduce(
      (sum, own) => sum + countsUnder(own, input.treatment).amount,
      back.get(t.id) ?? 0,
    );

  let billsPaid = 0;
  let billsToCome = 0;
  let setAside = 0;
  let payToCome = 0;
  let hasPay = false;
  const often: PlanBill[] = [];
  const rare: PlanBill[] = [];
  for (const item of items) {
    if (item.kind === 'transfer') continue;
    const paid = (charges.get(item.id) ?? []).filter(
      (t) => t.date >= from && t.date <= to && !t.excluded,
    );
    const dueOn = daysToCome(item, month, today);
    const due = dueOn.length === 0 ? 0 : dueOn.length * convert(item.expectedAmount, item.currency);
    if (item.kind === 'income') {
      if (paid.length > 0 || dueOn.length > 0) hasPay = true;
      if (dueOn.length > 0) noteMissing(item);
      payToCome += due;
      continue;
    }
    const paidOn = paid.map((t) => t.date).reverse();
    if (isRare(item) && item.status === 'active') {
      const share = -convert(monthlyEquivalent(item), item.currency);
      setAside += share;
      rare.push({ item, amount: share, paidOn, dueOn, rare: true });
      noteMissing(item);
      continue;
    }
    if (paid.length === 0 && dueOn.length === 0) continue;
    const out = -paid.reduce(
      (sum, t) =>
        sum +
        convert(costOf(t), t.currency, {
          mode: 'on',
          date: t.date,
        }),
      0,
    );
    billsPaid += out;
    billsToCome -= due;
    often.push({ item, amount: out - due, paidOn, dueOn, rare: false });
    noteMissing(item);
  }
  const firstDay = (b: PlanBill) => b.paidOn[0] ?? b.dueOn[0]!;
  often.sort((a, b) => firstDay(a).localeCompare(firstDay(b)) || b.amount - a.amount);
  rare.sort((a, b) => b.amount - a.amount);

  let planned = 0;
  for (const cost of costsIn(input.costs ?? [], month, today)) {
    if (cost.paid) continue;
    planned += convert(cost.amount, cost.currency);
    noteMissing(cost);
  }
  const savings = input.savings ? convert(input.savings.amount, input.savings.currency) : 0;

  const options = { from, to, currency, rates: input.rates };
  const summary = (list: readonly Transaction[]): SpendingSummary =>
    summarizeSpending(list, input.treatment, options);
  const everything = summary(input.transactions);
  // What came back for a bill came off that bill above.
  const other = summary(
    withMoneyBack(withoutBills(input.transactions, items, charges), [], input.treatment),
  );

  const incomeSetIn = incomeSetFor(month, input.incomes, hasPay);
  const set = incomeSetIn === null ? null : input.incomes![incomeSetIn]!;
  const income = set ? convert(set.amount, set.currency) : everything.income + payToCome;

  const bills = billsPaid + billsToCome;
  const leftToSpend = income - bills - setAside - planned - savings;
  return {
    month,
    currency,
    income,
    received: everything.income,
    payToCome,
    incomeSetIn,
    hasPay,
    bills,
    billsPaid,
    billsToCome,
    setAside,
    billList: [...often, ...rare],
    planned,
    savings,
    leftToSpend,
    spent: other.spending,
    remaining: leftToSpend - other.spending,
    missingRates: [...missing].sort(),
    leftOut,
    withoutRate: everything.missingRate,
  };
}

/** A purchase this many days from a planned cost can be the cost itself. */
const NEAR_DAYS = 10;
/** With more purchases than this around the same day, a shop is one you always go to. */
const REGULAR = 2;

/**
 * A purchase that looks like a planned cost you haven't ticked off: near its
 * day and within a tenth of its amount. Bills and shops you go to all the time
 * are left out. The nearest in amount wins.
 */
export function maybePaidWith(
  cost: PlannedCost,
  transactions: readonly Transaction[],
  treatment: TreatmentContext,
): Transaction | null {
  if (cost.paid) return null;
  const near = transactions.filter(
    (t) =>
      t.amount < 0 &&
      t.splitParentId === null &&
      Math.abs(daysBetween(cost.date, t.date)) <= NEAR_DAYS,
  );
  const visits = new Map<string, number>();
  for (const t of near) {
    const shop = shopKey(t.name);
    visits.set(shop, (visits.get(shop) ?? 0) + 1);
  }
  const off = (t: Transaction) => Math.abs(-t.amount - cost.amount);
  let best: Transaction | null = null;
  for (const t of near) {
    if (t.currency !== cost.currency || t.recurringId !== null) continue;
    if (off(t) * 10 > cost.amount || visits.get(shopKey(t.name))! > REGULAR) continue;
    if (!t.isSplitParent && reportTreatment(t, treatment).kind !== 'spending') continue;
    if (!best || off(t) < off(best)) best = t;
  }
  return best;
}
