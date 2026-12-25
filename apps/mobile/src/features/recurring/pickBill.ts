import {
  canBeCharge,
  goesThatWay,
  isAbout,
  isTiedByHand,
  merchantKey,
  minorDigits,
  PER_YEAR,
  scheduledDate,
  tieCharge,
  toMajor,
  whyNotCharge,
  type Alike,
  type Category,
  type LocalDate,
  type RecurringFrequency,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import type { Bills } from '../../data/bills';
import { NAME_MAX, FREQUENCIES, type RecurringDraft } from './recurringEdit';

/** What the sheet that says which bill a transaction is part of needs to know. */

/** The bill a transaction is a charge of, tied by the backend or found on this phone. */
export function billOf(bills: Bills, txn: Transaction): RecurringItem | undefined {
  if (txn.recurringId !== null) return bills.items.find((r) => r.id === txn.recurringId);
  if (!canBeCharge(txn) || isTiedByHand(txn)) return undefined;
  return bills.items.find((r) => bills.charges.get(r.id)?.some((t) => t.id === txn.id));
}

const words = (text: string) => new Set(merchantKey(text).split(' ').filter(Boolean));

/** The bills it can be a charge of: those that look like it first, cancelled ones last. */
export function pickable(items: readonly RecurringItem[], txn: Transaction): RecurringItem[] {
  const named = new Set([...words(txn.name), ...words(txn.rawName)]);
  const score = (item: RecurringItem) =>
    (item.status === 'cancelled' ? 4 : 0) +
    ([...words(item.name)].some((w) => named.has(w)) ? 0 : 2) +
    (isAbout(txn.amount, item.expectedAmount) ? 0 : 1);
  return items
    .filter((item) => item.kind !== 'transfer' && whyNotCharge(item, txn) === null)
    .sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
}

/** Other transactions of the same name as the bank writes it, that went the same way. */
export function namesakes(txn: Transaction, all: readonly Transaction[]): Transaction[] {
  const name = merchantKey(txn.rawName);
  if (!name) return [];
  return all.filter(
    (t) =>
      t.id !== txn.id &&
      canBeCharge(t) &&
      goesThatWay({ currency: txn.currency, expectedAmount: txn.amount }, t) &&
      merchantKey(t.rawName) === name,
  );
}

/**
 * Which others to bring along unless you say otherwise: all of that name, or
 * only those of about this amount where a name stands for several prices (an
 * app store, a person you send money to).
 */
export function usualAlike(txn: Transaction, all: readonly Transaction[]): Alike {
  if (!merchantKey(txn.rawName)) return 'none';
  return namesakes(txn, all).every((t) => isAbout(t.amount, txn.amount)) ? 'all' : 'about';
}

/** How many others each choice ties. */
export function alikeCounts(
  item: RecurringItem,
  txn: Transaction,
  all: readonly Transaction[],
): Record<Alike, number> {
  const others = all.filter((t) => t.recurringId === null || t.recurringId === item.id);
  const count = (alike: Alike) =>
    tieCharge(item, txn, alike, others, txn.updatedAt).transactions.length - 1;
  return { none: 0, all: count('all'), about: count('about') };
}

/** How often charges on these days come, by the usual gap between them. Monthly when there is one. */
export function usualFrequency(dates: readonly LocalDate[]): RecurringFrequency {
  const days = [...new Set(dates)].sort().map((d) => Date.parse(d) / 86_400_000);
  const gaps = days.slice(1).map((d, i) => d - days[i]!);
  if (gaps.length === 0) return 'monthly';
  const middle = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
  const off = (f: RecurringFrequency) => Math.abs(Math.log((middle * PER_YEAR[f]) / 365));
  return FREQUENCIES.reduce((best, f) => (off(f) < off(best) ? f : best), 'monthly');
}

/** The form for a new bill, filled in from one of its charges and others like it. */
export function draftFrom(
  txn: Transaction,
  all: readonly Transaction[],
  category: Category | undefined,
  today: LocalDate,
): RecurringDraft {
  const alike = usualAlike(txn, all);
  const like = [txn, ...namesakes(txn, all)]
    .filter((t) => alike === 'all' || isAbout(t.amount, txn.amount))
    .sort((a, b) => a.date.localeCompare(b.date));
  const frequency = usualFrequency(like.map((t) => t.date));
  const last = like.at(-1)!;
  let next = last.date;
  for (let n = 1; next <= today && n < 1000; n += 1)
    next = scheduledDate(last.date, frequency, n, like);
  const amounts = new Set(like.slice(-6).map((t) => t.amount));
  return {
    name: txn.name.slice(0, NAME_MAX),
    kind:
      txn.amount > 0
        ? 'income'
        : /subscri|stream|software/i.test(category?.name ?? '')
          ? 'subscription'
          : 'bill',
    amount: toMajor(Math.abs(last.amount), txn.currency).toFixed(minorDigits(txn.currency)),
    currency: txn.currency,
    frequency,
    nextDueDate: next,
    accountId: last.accountId,
    categoryId: txn.categoryId,
    // A price that went up once or twice is still a set price.
    isVariable: amounts.size > 2,
  };
}
