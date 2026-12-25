import {
  addMonthsToMonth,
  monthOf,
  payOff,
  type CurrencyCode,
  type DebtOrder,
  type LocalDate,
  type MinorUnits,
  type Payoff,
  type PlannedDebt,
  type YearMonth,
} from '@manaclaude/shared';
import type { Debt } from '../../data/debts';

/** Every debt, sorted by what a payoff plan can do with it. */
export interface DebtLists {
  /** In the plan, in its currency. */
  planned: PlannedDebt[];
  /** Cards paid in full every month: they cost no interest. */
  inFull: Debt[];
  /** Owed, but with no rate or no smallest payment to go by. */
  unknown: Debt[];
  /** Owed in a currency with no exchange rate to the plan's. */
  noRate: Debt[];
}

export function sortDebts(
  debts: readonly Debt[],
  convert: (amount: MinorUnits, from: CurrencyCode) => MinorUnits | null,
): DebtLists {
  const out: DebtLists = { planned: [], inFull: [], unknown: [], noRate: [] };
  for (const d of debts) {
    const { account, facts, terms } = d;
    if (terms.paidInFull) {
      out.inFull.push(d);
      continue;
    }
    if (account.balance <= 0) continue;
    if (facts.rate === null || !facts.minimum) {
      out.unknown.push(d);
      continue;
    }
    const balance = convert(account.balance, account.currency);
    const minimum = convert(facts.minimum, account.currency);
    if (balance === null || minimum === null) out.noRate.push(d);
    else out.planned.push({ id: account.id, balance, rate: facts.rate, minimum });
  }
  return out;
}

export interface PayoffPlan {
  /** With the money on top. */
  plan: Payoff;
  /** Each debt paid its minimum and nothing more. */
  least: Payoff;
  /** What starting with the smallest debt costs over starting with the dearest; 0 when it's the same. */
  orderCosts: MinorUnits;
  /** The debts in the order they are gone, with the month. */
  steps: { id: string; month: YearMonth | null }[];
}

/** The month that is `months` payments from now, this month's payment being the first. */
export const payoffMonth = (months: number, today: LocalDate): YearMonth =>
  addMonthsToMonth(monthOf(today), months - 1);

export function planPayoff(
  debts: readonly PlannedDebt[],
  { extra, order }: { extra: MinorUnits; order: DebtOrder },
  today: LocalDate,
): PayoffPlan {
  const plan = payOff(debts, { extra, order });
  const other = payOff(debts, { extra, order: 'rate' });
  return {
    plan,
    least: payOff(debts, null),
    orderCosts:
      order === 'balance' && plan.months !== null ? Math.max(0, plan.interest - other.interest) : 0,
    steps: debts
      .map((d) => ({ id: d.id, done: plan.doneIn.get(d.id) ?? null }))
      .sort((a, b) => (a.done ?? Infinity) - (b.done ?? Infinity))
      .map(({ id, done }) => ({ id, month: done === null ? null : payoffMonth(done, today) })),
  };
}

/** "14 months", "2 years", "2 years 3 months". */
export function monthsText(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (years === 0) return say(rest, 'month');
  return rest === 0 ? say(years, 'year') : `${say(years, 'year')} ${say(rest, 'month')}`;
}
