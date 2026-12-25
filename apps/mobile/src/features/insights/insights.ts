import {
  addDays,
  addMonthsToMonth,
  convertAmount,
  daysBetween,
  daysInMonth,
  expectedCharges,
  formatComingDate,
  formatMoney,
  formatMonth,
  monthOf,
  passBalance,
  priceIncrease,
  untilPayday,
  type Account,
  type ColorSlot,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type MinorUnits,
  type Pass,
  type Settings,
} from '@manaclaude/shared';
import { billsOf } from '../../data/bills';
import { debtsOf, openDebts } from '../../data/debts';
import { isBalanceUnknown } from '../../data/manualBalance';
import { netWorthHistory, currentNetWorth } from '../../data/metrics';
import type { Lookups } from '../../data/selectors';
import type { IconName } from '../../design/components/Icon';
import { budgetForMonth } from '../budgets/useBudgetData';
import { dayWords, toPayText } from '../debts/debtText';
import { goalStatus } from '../planning/goalStatus';
import { categoryPath, usualMonth } from '../reports/category';
import { firstMonth } from '../reports/counted';
import { formatShare } from '../reports/format';
import { monthSums, perMonth } from '../reports/months';

/**
 * Things worth knowing, worked out on the device from what is in the app:
 * no AI and nothing sent anywhere. Each one is about a fact that stays the
 * same for a while, and its id names that fact, so putting it away lasts
 * until there is something new to say.
 */
export interface Insight {
  id: string;
  title: string;
  body: string;
  icon: IconName;
  color: ColorSlot;
  /** Can cost you something soon: shown first. */
  urgent: boolean;
  /** What a tap opens. */
  href: string;
}

export interface InsightInput {
  data: FinanceDataset;
  /** What net worth is worked out from: `data`, with your gift cards when they count. */
  worth: FinanceDataset;
  lookups: Lookups;
  lowBalances: Settings['lowBalances'];
  billingNotes: Settings['billingNotes'];
  debtTerms: Settings['debtTerms'];
  today: LocalDate;
  currency: CurrencyCode;
  /** Gift cards and passes; null until they are loaded. */
  passes: readonly Pass[] | null;
  /** The backend raises an alert for each price rise, so there is no need to say it twice. */
  pricesInAlerts: boolean;
}

/** A gift card is brought up this many days before it runs out. */
const EXPIRES_WITHIN = 30;
/** A trial or plan is brought up this many days before it ends. */
const ENDS_WITHIN = 7;
/** A card or loan is brought up this many days before it is due. */
const DUE_WITHIN = 5;
/** Bills looked at when no payday is known. */
const WITHOUT_PAYDAY = 14;
/** Price rises stay worth a look for this long. */
const PRICE_DAYS = 45;
/** Days into a month in which the one before it is news. */
const NEWS_DAYS = 7;

/** Money a bill can be paid from. */
export const isSpendable = (a: Pick<Account, 'type'>): boolean =>
  a.type === 'checking' || a.type === 'savings' || a.type === 'cash';

/** Everything there is to say today, most pressing first. */
export function buildInsights(input: InsightInput): Insight[] {
  const all = [
    ...balances(input),
    ...dueDates(input),
    ...beforePayday(input),
    ...endingPlans(input),
    ...expiring(input),
    ...prices(input),
    ...budgets(input),
    ...categories(input),
    ...lastMonth(input),
    ...goals(input),
    ...milestone(input),
    ...idleCash(input),
  ];
  return [...all.filter((i) => i.urgent), ...all.filter((i) => !i.urgent)];
}

const whole = (amount: MinorUnits, currency: CurrencyCode) =>
  formatMoney(amount, currency, { cents: 'never' });

/** With cents only when there are some: for an amount someone typed in. */
export const round = (amount: MinorUnits, currency: CurrencyCode) =>
  formatMoney(amount, currency, { cents: amount % 100 === 0 ? 'never' : 'always' });

function balances({ data, lowBalances, today }: InsightInput): Insight[] {
  const month = monthOf(today);
  const out: Insight[] = [];
  for (const a of data.accounts) {
    if (a.hidden || !isSpendable(a) || isBalanceUnknown(a)) continue;
    const limit = lowBalances?.[a.id];
    const base = { icon: 'wallet', color: 'c11', urgent: true, href: `/accounts/${a.id}` } as const;
    if (a.balance < 0)
      out.push({
        ...base,
        id: `overdrawn:${a.id}:${month}`,
        title: `${a.name} is overdrawn`,
        body: `By ${formatMoney(-a.balance, a.currency)}. Many banks charge a fee for it.`,
      });
    else if (limit !== undefined && a.balance < limit)
      out.push({
        ...base,
        id: `low:${a.id}:${month}`,
        title: `${a.name} is down to ${whole(a.balance, a.currency)}`,
        body: `You asked to be told under ${round(limit, a.currency)}.`,
      });
  }
  return out;
}

/** Cards and loans to pay in the next days, and the ones whose day went by without a payment. */
function dueDates({ data, lookups, debtTerms, today }: InsightInput): Insight[] {
  return openDebts(debtsOf(data, lookups, debtTerms, today), today, DUE_WITHIN)
    .filter((d) => d.due.state === 'late' || !d.terms.autopay)
    .map((d) => {
      const { account, due } = d;
      const late = due.state === 'late';
      return {
        id: `due:${account.id}:${due.date}${late ? ':late' : ''}`,
        title: late
          ? `${account.name} was due on ${formatComingDate(due.date, today)}`
          : `${account.name} is due ${dayWords(due.date, today)}`,
        body: late
          ? 'No payment has shown up here. If you did pay, check that it went through.'
          : toPayText(d),
        icon: 'credit-card',
        color: 'c11',
        urgent: late || daysBetween(today, due.date) <= 2,
        href: `/accounts/${account.id}`,
      };
    });
}

/** Bills that come to more than the account they are paid from holds. */
function beforePayday({ data, today }: InsightInput): Insight[] {
  const { items } = billsOf(data);
  const pay = untilPayday(items, today);
  const until = pay?.payday ?? addDays(today, WITHOUT_PAYDAY);
  const charges =
    pay?.charges ??
    expectedCharges(items, today, WITHOUT_PAYDAY).filter((c) => c.item.expectedAmount < 0);
  const out: Insight[] = [];
  for (const a of data.accounts) {
    if (a.hidden || !isSpendable(a) || isBalanceUnknown(a) || a.balance <= 0) continue;
    // All of a shared bill leaves the account, whoever pays you back for it later.
    const due = charges
      .filter((c) => c.item.accountId === a.id)
      .reduce(
        (s, c) =>
          s +
          (convertAmount(-c.item.expectedAmount, c.item.currency, a.currency, data.fxRates) ?? 0),
        0,
      );
    if (due <= a.balance) continue;
    out.push({
      id: `short:${a.id}:${until}`,
      title: `${a.name} may not cover your bills`,
      body: `${whole(due, a.currency)} is due ${
        pay ? `before you are paid on ${formatComingDate(until, today)}` : 'in the next 14 days'
      }, and it holds ${whole(a.balance, a.currency)}.`,
      icon: 'triangle-alert',
      color: 'c11',
      urgent: true,
      href: '/recurring',
    });
  }
  return out;
}

/** Trials and plans that charge again unless you cancel in time. */
function endingPlans({ data, billingNotes, today }: InsightInput): Insight[] {
  const out: Insight[] = [];
  for (const item of billsOf(data).items) {
    const ends = billingNotes?.[item.id]?.endsOn;
    if (!ends || item.status === 'cancelled') continue;
    const days = daysBetween(today, ends);
    if (days < 0 || days > ENDS_WITHIN) continue;
    const when =
      days === 0 ? 'today' : days === 1 ? 'tomorrow' : `on ${formatComingDate(ends, today)}`;
    out.push({
      id: `ends:${item.id}:${ends}`,
      title: `${item.name} ends ${when}`,
      body: `Cancel before then if you don't want to pay ${formatMoney(Math.abs(item.expectedAmount), item.currency)} for more.`,
      icon: 'clock',
      color: 'c8',
      urgent: days <= 3,
      href: `/recurring/${item.id}`,
    });
  }
  return out;
}

function expiring({ passes, today }: InsightInput): Insight[] {
  const out: Insight[] = [];
  for (const p of passes ?? []) {
    if (p.archived || !p.expiresOn) continue;
    const days = daysBetween(today, p.expiresOn);
    if (days < 0 || days > EXPIRES_WITHIN) continue;
    const left = passBalance(p);
    // An empty card has nothing to lose.
    if (left !== null && left <= 0) continue;
    const when =
      days === 0 ? 'today' : days === 1 ? 'tomorrow' : `on ${formatComingDate(p.expiresOn, today)}`;
    out.push({
      id: `pass:${p.id}:${p.expiresOn}`,
      title: `${p.name} runs out ${when}`,
      body:
        left !== null && p.currency
          ? `${formatMoney(left, p.currency)} is left on it.`
          : 'Use it before then.',
      icon: p.kind === 'gift_card' ? 'gift' : 'ticket',
      color: 'c9',
      urgent: days <= 7,
      href: `/passes/${p.id}`,
    });
  }
  return out;
}

function prices({ data, today, pricesInAlerts }: InsightInput): Insight[] {
  if (pricesInAlerts) return [];
  const out: Insight[] = [];
  for (const item of billsOf(data).items) {
    if (item.status !== 'active') continue;
    const up = priceIncrease(item);
    if (!up || daysBetween(up.since, today) > PRICE_DAYS) continue;
    out.push({
      id: `price:${item.id}:${up.since}`,
      title: `${item.name} went up to ${formatMoney(up.to, item.currency)}`,
      body: `It was ${formatMoney(up.from, item.currency)}. That is ${whole(up.yearlyImpact, item.currency)} more a year.`,
      icon: 'trending-up',
      color: 'c8',
      urgent: false,
      href: `/recurring/${item.id}`,
    });
  }
  return out;
}

/** About 25 dollars, in any currency: less than that isn't worth a line. */
function small({ data, currency }: InsightInput): MinorUnits {
  return convertAmount(2_500, 'USD', currency, data.fxRates) ?? 2_500;
}

/** Budgets that will not last the month at this pace. */
function budgets(input: InsightInput): Insight[] {
  const { data, lookups, today, currency } = input;
  const month = monthOf(today);
  const day = Number(today.slice(8, 10));
  const days = daysInMonth(month);
  // Too early to tell, or too late to change anything.
  if (day < 6 || days - day < 3) return [];
  const { lines } = budgetForMonth(data, lookups.treatment, month, currency, today);
  const purchases = new Map<Id, number>();
  for (const t of data.transactions)
    if (t.categoryId && t.amount < 0 && t.date.startsWith(month))
      purchases.set(t.categoryId, (purchases.get(t.categoryId) ?? 0) + 1);
  return lines
    .filter((l) => l.flexType !== 'fixed' && l.available > 0 && l.spent > 0)
    .map((l) => ({
      line: l,
      // One big purchase early on says nothing about the rest of the month.
      over:
        (purchases.get(l.categoryId) ?? 0) < 3
          ? 0
          : Math.round((l.spent / day) * days) - l.budgeted - l.rolledOver,
    }))
    .filter(
      ({ line, over }) => over >= small(input) && over > (line.budgeted + line.rolledOver) / 10,
    )
    .sort((a, b) => b.over - a.over)
    .slice(0, 2)
    .map(({ line, over }) => {
      const c = lookups.categoriesById.get(line.categoryId);
      return {
        id: `pace:${month}:${line.categoryId}`,
        title: `${c?.name ?? 'A budget'} is on course to go ${whole(over, currency)} over`,
        body: `${whole(line.available, currency)} is left for ${days - day + 1} days.`,
        icon: c?.icon ?? 'chart-pie',
        color: c?.color ?? 'c12',
        urgent: false,
        href: categoryPath(line.categoryId, { side: 'spending', month }),
      };
    });
}

/** Categories that came to more this month already than they usually do in a whole one. */
function categories(input: InsightInput): Insight[] {
  const { data, lookups, today, currency } = input;
  const month = monthOf(today);
  const sums = monthSums(data, lookups.treatment, currency);
  const oldest = firstMonth(data.transactions);
  return [...(sums.get(month)?.spendingBy ?? [])]
    .map(([id, amount]) => ({
      id,
      amount,
      usual: usualMonth(
        perMonth(sums, (m) => m.spendingBy.get(id) ?? 0),
        month,
        oldest,
      ),
    }))
    .filter(
      ({ amount, usual }) =>
        usual !== null &&
        usual.amount > 0 &&
        amount > usual.amount * 1.25 &&
        amount - usual.amount >= small(input),
    )
    .sort((a, b) => b.amount - b.usual!.amount - (a.amount - a.usual!.amount))
    .slice(0, 2)
    .map(({ id, amount, usual }) => {
      const c = lookups.categoriesById.get(id);
      return {
        id: `usual:${month}:${id}`,
        title: `${c?.name ?? 'Uncategorized'}: more than usual`,
        body: `${whole(amount, currency)} so far this month. A usual month is ${whole(usual!.amount, currency)}.`,
        icon: c?.icon ?? 'circle',
        color: c?.color ?? 'c12',
        urgent: false,
        href: categoryPath(id, { side: 'spending', month }),
      };
    });
}

/** In the first days of a month, how the one before it went. */
function lastMonth({ data, lookups, today, currency }: InsightInput): Insight[] {
  if (Number(today.slice(8, 10)) > NEWS_DAYS) return [];
  const month = addMonthsToMonth(monthOf(today), -1);
  const oldest = firstMonth(data.transactions);
  // The month the history starts in may hold only a few days.
  if (oldest === null || month <= oldest) return [];
  const sums = monthSums(data, lookups.treatment, currency);
  const m = sums.get(month);
  if (!m || m.spending <= 0) return [];
  const name = formatMonth(month).split(' ')[0]!;
  const usual = usualMonth(
    perMonth(sums, (x) => x.spending),
    month,
    oldest,
  );
  const diff = usual ? m.spending - usual.amount : 0;
  const same = !usual || Math.abs(diff) < usual.amount * 0.03;
  const out: Insight[] = [
    {
      id: `month:${month}`,
      title: `${name} came to ${whole(m.spending, currency)}`,
      body: !usual
        ? 'See where it went.'
        : same
          ? 'About what a month usually costs you.'
          : `${whole(Math.abs(diff), currency)} ${diff > 0 ? 'more' : 'less'} than a usual month.`,
      icon: 'calendar',
      color: 'c4',
      urgent: false,
      href: `/recaps/month?month=${month}`,
    },
  ];
  if (m.income > 0) {
    const kept = m.income - m.spending;
    out.push({
      id: `kept:${month}`,
      title:
        kept >= 0
          ? `You kept ${formatShare(kept / m.income)} of ${name}'s income`
          : `${name} cost more than you earned`,
      body: `${whole(m.income, currency)} came in and ${whole(m.spending, currency)} went out.`,
      icon: 'piggy-bank',
      color: 'c5',
      urgent: false,
      href: '/reports',
    });
  }
  return out;
}

function goals({ data, today }: InsightInput): Insight[] {
  return data.goals.flatMap((g) => {
    const { progress } = goalStatus(g, data.accounts, data.fxRates, monthOf(today));
    if (!progress || progress.fraction < 1) return [];
    return [
      {
        id: `goal:${g.id}:${g.targetAmount}`,
        title: `You reached your goal: ${g.name}`,
        body: `${whole(progress.current, g.currency)} of ${whole(g.targetAmount, g.currency)}.`,
        icon: 'flag' as const,
        color: 'c5' as const,
        urgent: false,
        href: '/planning',
      },
    ];
  });
}

/** Round numbers worth a mention, in whole units. In rupees they follow lakhs and crores. */
const STEPS = [1, 2.5, 5, 7.5];
const MILESTONES = (currency: CurrencyCode): number[] => {
  const [first, last] = currency === 'INR' ? [100_000, 1e10] : [1_000, 1e9];
  const out: number[] = [];
  for (let k = first; k <= last; k *= 10) for (const s of STEPS) out.push(k * s);
  return out;
};

/** A round number net worth passed for the first time in the last 30 days. */
function milestone({ worth, today, currency }: InsightInput): Insight[] {
  const history = netWorthHistory(worth, currency);
  const since = addDays(today, -30);
  const before = history.filter((p) => p.date < since);
  if (before.length === 0) return [];
  const now = currentNetWorth(worth, currency).netWorth;
  const best = Math.max(...before.map((p) => p.value));
  const passed = MILESTONES(currency)
    .map((v) => v * 100)
    .findLast((v) => v <= now);
  if (passed === undefined || best >= passed) return [];
  const change = now - before[before.length - 1]!.value;
  return [
    {
      id: `milestone:${currency}:${passed}`,
      title: `Your net worth passed ${whole(passed, currency)}`,
      body: `${whole(now, currency)} now, ${whole(change, currency)} more than 30 days ago.`,
      icon: 'trophy',
      color: 'c10',
      urgent: false,
      href: '/networth',
    },
  ];
}

/** Checking that holds far more than it needs to. */
function idleCash({ data, lookups, today }: InsightInput): Insight[] {
  const month = monthOf(today);
  const quarter = `${month.slice(0, 4)}q${Math.ceil(Number(month.slice(5)) / 3)}`;
  const oldest = firstMonth(data.transactions);
  return data.accounts.flatMap((a) => {
    if (a.hidden || a.type !== 'checking' || isBalanceUnknown(a)) return [];
    const usual = usualMonth(
      perMonth(monthSums(data, lookups.treatment, a.currency), (m) => m.spending),
      month,
      oldest,
    );
    if (!usual || usual.amount <= 0 || a.balance < usual.amount * 4) return [];
    return [
      {
        id: `idle:${a.id}:${quarter}`,
        title: `${a.name} holds ${Math.floor(a.balance / usual.amount)} months of spending`,
        body: `${whole(a.balance, a.currency)}, and a usual month costs ${whole(usual.amount, a.currency)}. A savings account would pay interest on what you don't need soon.`,
        icon: 'piggy-bank' as const,
        color: 'c1' as const,
        urgent: false,
        href: `/accounts/${a.id}`,
      },
    ];
  });
}
