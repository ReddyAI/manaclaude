import type { Account, AccountType } from '../model/account';
import type { Id, LocalDate, MinorUnits, YearMonth } from '../model/common';
import type { DebtOrder, DebtTerms } from '../model/settings';
import { ACTIVE_TRANSFER_LINK_STATUSES, type Transaction } from '../model/transaction';
import type { TreatmentContext } from '../policy/treatment';
import { addDays, addMonthsToMonth, daysBetween, daysInMonth, monthOf } from '../dates/dates';
import { decToNumber } from '../money/decimal';

/**
 * Paying off cards and loans: when each falls due, whether it was paid, and how
 * long a set of them takes at a given amount a month. Pure functions; every
 * debt in a plan is in one currency.
 */

const onDay = (month: YearMonth, day: number): LocalDate =>
  `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;

/** The next time a monthly due day comes round, today included. */
export function nextDueDate(dueDay: number, today: LocalDate): LocalDate {
  const month = monthOf(today);
  const due = onDay(month, dueDay);
  return due >= today ? due : onDay(addMonthsToMonth(month, 1), dueDay);
}

/** What is known about paying one card or loan. */
export interface DebtFacts {
  /** The next day a payment is due, today included. */
  due: LocalDate | null;
  /** The day of the month that comes round on. */
  dueDay: number | null;
  /** The least a payment takes. */
  minimum: MinorUnits | null;
  /** Yearly interest in percent. */
  rate: number | null;
  /** The statement that has to be paid by `due`. */
  statement: { balance: MinorUnits; date: LocalDate } | null;
}

/** A statement is made this many days before its due date at most. */
const STATEMENT_WITHIN = 35;

/** What you typed in wins over what the bank says. */
export function debtFacts(
  account: Pick<
    Account,
    'interestRate' | 'nextPaymentDue' | 'minimumPayment' | 'statementBalance' | 'statementDate'
  >,
  terms: DebtTerms | undefined,
  today: LocalDate,
): DebtFacts {
  const bank = account.nextPaymentDue ?? null;
  const dueDay = terms?.dueDay ?? (bank === null ? null : Number(bank.slice(8)));
  const due =
    dueDay === null
      ? null
      : // A bank's date that has passed is from its last month: the day stays the same.
        terms?.dueDay === undefined && bank !== null && bank >= today
        ? bank
        : nextDueDate(dueDay, today);
  const { statementBalance: balance = null, statementDate: date = null } = account;
  const rate = terms?.interestRate ?? account.interestRate;
  return {
    due,
    dueDay,
    minimum: terms?.minimum ?? account.minimumPayment ?? null,
    rate: rate === null ? null : decToNumber(rate),
    statement:
      due !== null && balance !== null && date !== null && date >= addDays(due, -STATEMENT_WITHIN)
        ? { balance, date }
        : null,
  };
}

/**
 * True for money paid into a card or loan. A shop's refund lowers what a card
 * owes too, but no bank takes it for a payment.
 */
export function isDebtPayment(
  txn: Transaction,
  type: AccountType,
  { categoriesById, transferLinksById }: TreatmentContext,
): boolean {
  if (txn.amount <= 0 || txn.isSplitParent) return false;
  if (type !== 'credit_card' || txn.kind !== 'regular') return true;
  const link = txn.transferLinkId ? transferLinksById.get(txn.transferLinkId) : undefined;
  if (link && ACTIVE_TRANSFER_LINK_STATUSES.includes(link.status)) return true;
  return !!txn.categoryId && categoriesById.get(txn.categoryId)?.kind === 'transfer';
}

/** Payments this old still say that an account lists its payments. */
export const DEBT_PAYMENT_DAYS = 100;

/** How one due date stands. */
export interface DebtDue {
  date: LocalDate;
  state: 'coming' | 'paid' | 'late';
  /** What came in for it so far. */
  paid: MinorUnits;
  /** The least that is still to pay, where a minimum is known. */
  least: MinorUnits | null;
  /** What is still to pay of the statement, where the bank says what it came to. */
  statementLeft: MinorUnits | null;
}

/**
 * Without a statement a payment counts for a due date when it comes in the
 * three weeks up to it: a card's statement is never made later than that.
 */
const COUNTS_WITHIN = 21;
/** A due date without a payment is brought up this long after it has passed. */
const LATE_DAYS = 7;

/**
 * The due date to think of now: the next one, or for a week the one that has
 * passed without a payment. Null when no due date is known and when nothing is
 * owed. A missed date is only told where payments were seen before and money
 * was owed at the time, so an account that never lists its payments keeps quiet.
 */
export function debtDue(input: {
  account: Pick<Account, 'type' | 'balance'>;
  facts: DebtFacts;
  terms?: DebtTerms;
  /** What was paid into the account, as positive amounts. */
  payments: readonly { date: LocalDate; amount: MinorUnits }[];
  /** What was owed at the end of an earlier day; null when that isn't known. */
  owedOn: (date: LocalDate) => MinorUnits | null;
  today: LocalDate;
}): DebtDue | null {
  const { account, facts, terms, payments, owedOn, today } = input;
  const { due, dueDay, minimum, statement } = facts;
  if (due === null || dueDay === null) return null;
  const paidAfter = (day: LocalDate) =>
    payments.reduce((s, p) => (p.date > day && p.date <= today ? s + p.amount : s), 0);

  const before = onDay(addMonthsToMonth(monthOf(due), -1), dueDay);
  const counted = addDays(before, -COUNTS_WITHIN);
  if (
    account.balance > 0 &&
    before < today &&
    daysBetween(before, today) <= LATE_DAYS &&
    paidAfter(counted) === 0 &&
    paidAfter(addDays(before, -DEBT_PAYMENT_DAYS)) > 0 &&
    (owedOn(counted) ?? 0) > 0
  )
    return { date: before, state: 'late', paid: 0, least: minimum, statementLeft: null };

  const paid = paidAfter(statement?.date ?? addDays(due, -COUNTS_WITHIN));
  const least = minimum === null ? null : Math.max(0, minimum - paid);
  const statementLeft = statement && Math.max(0, statement.balance - paid);
  if (paid === 0 && (account.balance <= 0 || statementLeft === 0)) return null;
  const enough =
    // A loan's interest may be booked apart, so any payment is the month's payment.
    account.type !== 'credit_card' || account.balance <= 0 || statementLeft === 0
      ? true
      : terms?.paidInFull && statementLeft !== null
        ? false
        : (least ?? 0) === 0;
  return { date: due, state: paid > 0 && enough ? 'paid' : 'coming', paid, least, statementLeft };
}

/** One debt as a payoff plan sees it. */
export interface PlannedDebt {
  id: Id;
  /** What is owed now, as a positive amount. */
  balance: MinorUnits;
  /** Yearly interest in percent. */
  rate: number;
  /** The least that is paid on it each month. */
  minimum: MinorUnits;
}

export interface Payoff {
  /** Months until nothing is owed; null when these payments never get there. */
  months: number | null;
  /** Interest on the way. */
  interest: MinorUnits;
  /** The month each debt is gone in, 1 being the first; missing for one that never is. */
  doneIn: ReadonlyMap<Id, number>;
  /** What is owed at the start and at the end of each month. */
  owed: MinorUnits[];
}

/** Fifty years: anything longer is as good as never. */
const LONGEST = 600;

/**
 * Month by month until nothing is owed. Interest is added first, then every
 * debt gets its minimum. With an order, the money on top goes to one debt at a
 * time, and what a finished debt used to take goes to the next. Without one,
 * each debt is paid its minimum and nothing more.
 */
export function payOff(
  debts: readonly PlannedDebt[],
  plan: { extra: MinorUnits; order: DebtOrder } | null,
): Payoff {
  const list = debts.filter((d) => d.balance > 0).map((d) => ({ ...d }));
  const first =
    plan?.order === 'balance'
      ? (a: PlannedDebt, b: PlannedDebt) => a.balance - b.balance || b.rate - a.rate
      : (a: PlannedDebt, b: PlannedDebt) => b.rate - a.rate || a.balance - b.balance;
  list.sort(first);
  const aMonth = list.reduce((s, d) => s + d.minimum, 0) + (plan?.extra ?? 0);
  const doneIn = new Map<Id, number>();
  const total = () => list.reduce((s, d) => s + d.balance, 0);
  const owed = [total()];
  let interest = 0;
  let month = 0;
  while (owed[month]! > 0 && month < LONGEST) {
    month += 1;
    let left = aMonth;
    for (const d of list) {
      if (d.balance === 0) continue;
      const charged = Math.round((d.balance * d.rate) / 1200);
      interest += charged;
      d.balance += charged;
      const paid = Math.min(d.minimum, d.balance);
      d.balance -= paid;
      left -= paid;
    }
    if (plan)
      for (const d of list) {
        const paid = Math.min(left, d.balance);
        d.balance -= paid;
        left -= paid;
      }
    for (const d of list) if (d.balance === 0 && !doneIn.has(d.id)) doneIn.set(d.id, month);
    owed.push(total());
  }
  return { months: owed[month] === 0 ? month : null, interest, doneIn, owed };
}
