import {
  classifyAccountType,
  daysBetween,
  debtDue,
  debtFacts,
  isDebtPayment,
  type Account,
  type DebtDue,
  type DebtFacts,
  type DebtTerms,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type MinorUnits,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { billsOf } from './bills';
import { memoOn } from './memo';
import { accountHistory } from './metrics';
import { useLookups, useToday, type Lookups } from './selectors';
import { useSettings } from './settingsStore';
import { useFinance } from './store';

/** One card or loan: what is known about paying it, and how its due date stands. */
export interface Debt {
  account: Account;
  /** What you typed in yourself. */
  terms: DebtTerms;
  facts: DebtFacts;
  /** Null when nothing is owed or no due date is known. */
  due: DebtDue | null;
  /** What is still to pay for `due`; null when nobody says how much that is. */
  toPay: MinorUnits | null;
  /** The bill on Recurring that stands for these payments already. */
  bill: RecurringItem | null;
}

const NO_TERMS: DebtTerms = {};
/** A bill of exactly the least payment is that payment when the two fall due this close together. */
const SAME_DUE_DAYS = 5;

/** Every card and loan that is shown, in the order of the accounts. */
export function debtsOf(
  data: FinanceDataset,
  lookups: Lookups,
  terms: Readonly<Record<Id, DebtTerms>> | undefined,
  today: LocalDate,
): readonly Debt[] {
  return memoOn(data, `debts|${today}`, terms, () => {
    const accounts = data.accounts.filter(
      (a) => !a.hidden && classifyAccountType(a.type) === 'liability',
    );
    const payments = new Map<Id, Transaction[]>(accounts.map((a) => [a.id, []]));
    const types = new Map(accounts.map((a) => [a.id, a.type]));
    for (const t of data.transactions) {
      const type = t.amount > 0 ? types.get(t.accountId) : undefined;
      if (type && isDebtPayment(t, type, lookups.treatment)) payments.get(t.accountId)!.push(t);
    }
    const { items } = billsOf(data);
    return accounts.map((account): Debt => {
      const own = terms?.[account.id] ?? NO_TERMS;
      const facts = debtFacts(account, own, today);
      const paid = payments.get(account.id)!;
      const history = accountHistory(data, account);
      const due = debtDue({
        account,
        facts,
        terms: own,
        payments: paid,
        owedOn: (date) => history.findLast((p) => p.date <= date)?.value ?? null,
        today,
      });
      return {
        account,
        terms: own,
        facts,
        due,
        toPay: due && toPay(due, own),
        bill: billFor(account, facts, paid, items, lookups),
      };
    });
  });
}

function toPay(due: DebtDue, terms: DebtTerms): MinorUnits | null {
  // The minimum is of no use to someone who pays it all.
  if (terms.paidInFull) return due.statementLeft;
  return due.least ?? due.statementLeft;
}

/** The bill these payments are charges of: by the link between the two sides, or by amount and day. */
function billFor(
  account: Account,
  facts: DebtFacts,
  payments: readonly Transaction[],
  bills: readonly RecurringItem[],
  { linksById, transactionsById }: Lookups,
): RecurringItem | null {
  const active = bills.filter((b) => b.status === 'active' && b.expectedAmount < 0);
  for (const p of payments) {
    const link = p.transferLinkId ? linksById.get(p.transferLinkId) : undefined;
    const out = link && transactionsById.get(link.outTransactionId);
    // A loan payment is split into principal and interest, and the bill is on the whole of it.
    const whole = out?.splitParentId ? transactionsById.get(out.splitParentId) : undefined;
    const id = out?.recurringId ?? whole?.recurringId;
    const bill = id ? active.find((b) => b.id === id) : undefined;
    if (bill) return bill;
  }
  const { due, minimum } = facts;
  if (due === null || !minimum) return null;
  return (
    active.find(
      (b) =>
        b.currency === account.currency &&
        -b.expectedAmount === minimum &&
        b.nextDueDate !== null &&
        Math.abs(daysBetween(b.nextDueDate, due)) <= SAME_DUE_DAYS,
    ) ?? null
  );
}

/** A due date that still needs a payment, or passed without one. */
export type OpenDebt = Debt & { due: DebtDue };

/**
 * The due dates of the next days without a payment yet, and the ones missed,
 * soonest first. Debts a bill stands for are left to that bill.
 */
export function openDebts(debts: readonly Debt[], today: LocalDate, days: number): OpenDebt[] {
  return debts
    .filter(
      (d): d is OpenDebt =>
        d.due !== null &&
        d.due.state !== 'paid' &&
        d.bill === null &&
        daysBetween(today, d.due.date) <= days,
    )
    .sort((a, b) => a.due.date.localeCompare(b.due.date));
}

export function useDebts(): readonly Debt[] {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  return debtsOf(data, lookups, useSettings().debtTerms, today);
}
