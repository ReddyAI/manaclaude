import {
  addDays,
  formatMoney,
  formatShortDate,
  lastDay,
  sharesToMake,
  type CurrencyCode,
  type LedgerEntry,
  type LocalDate,
  type MinorUnits,
  type PersonAccount,
  type SharedCosts,
  type Sharing,
  type SharingRule,
  type Tag,
  type Transaction,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import { openAmounts } from './owes';

/** What the shared costs screens show, worked out from the ledger. */

export interface PersonLine {
  person: Tag;
  account: PersonAccount;
  /** Everything open with them, in one currency. */
  total: MinorUnits;
}

export interface SharedOverview {
  /** What others owe you, and what you owe others: both 0 or more. */
  owed: MinorUnits;
  owe: MinorUnits;
  /** Something is open, the most first. */
  open: PersonLine[];
  /** Even, with something in the last two months, or new. */
  even: PersonLine[];
  /** Even for longer than that. */
  earlier: PersonLine[];
}

const RECENT_DAYS = 60;

export function overview(
  shared: SharedCosts,
  today: LocalDate,
  convert: (amount: MinorUnits, currency: CurrencyCode) => MinorUnits | null,
): SharedOverview {
  const result: SharedOverview = { owed: 0, owe: 0, open: [], even: [], earlier: [] };
  const since = addDays(today, -RECENT_DAYS);
  for (const person of shared.people.values()) {
    const account = shared.accounts.get(person.id);
    if (!account) continue;
    let total = 0;
    for (const { currency, amount } of openAmounts(account)) {
      const here = convert(amount, currency) ?? 0;
      total += here;
      if (here > 0) result.owed += here;
      else result.owe -= here;
    }
    const line = { person, account, total };
    const last = lastDay(account);
    if (account.owes.size > 0) result.open.push(line);
    else if (last === null || last >= since) result.even.push(line);
    else result.earlier.push(line);
  }
  result.open.sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  return result;
}

/** The purchases a standing choice would divide right away. */
export function ruleReach(
  rule: SharingRule,
  transactions: readonly Transaction[],
  lookups: Lookups,
  sharing: Sharing,
  today: LocalDate,
): Transaction[] {
  return sharesToMake(
    transactions,
    { ...sharing, rules: [rule], waiting: [] },
    lookups.shared,
    lookups.treatment,
    today,
  ).shares.map((s) => s.txn);
}

/** What a line on someone's account is: the purchase it is a part of, or a payment. */
export function entryTitle(entry: LedgerEntry, person: string): string {
  if (entry.whole) return entry.whole.name;
  if (entry.txn.name.startsWith(`${person} paid: `)) return entry.txn.name;
  return entry.change < 0 ? 'Paid you back' : entry.txn.name;
}

/** Entries since the account was last even, oldest first: what the open amount is made of. */
export function openEntries(account: PersonAccount, currency: CurrencyCode): LedgerEntry[] {
  let left = account.owes.get(currency) ?? 0;
  const open: LedgerEntry[] = [];
  // Newest first: take entries off until nothing was open before them.
  for (const entry of account.entries) {
    if (left === 0) break;
    if (entry.txn.currency !== currency) continue;
    open.push(entry);
    left -= entry.change;
  }
  return open.reverse();
}

/** Lines in a message, so a long history stays readable. */
const MOST_LINES = 12;

/** A message that asks for what is open, with what it is for. */
export function askText(person: Tag, account: PersonAccount): string {
  const blocks = openAmounts(account)
    .filter((o) => o.amount > 0)
    .map(({ currency, amount }) => {
      const entries = openEntries(account, currency);
      const shown = entries.slice(-MOST_LINES);
      const before = entries
        .slice(0, entries.length - shown.length)
        .reduce((sum, e) => sum + e.change, 0);
      const line = (what: string, change: MinorUnits) =>
        `${what}: ${formatMoney(change, currency)}`;
      return [
        `${formatMoney(amount, currency)}:`,
        ...(before !== 0 ? [line('Before that', before)] : []),
        ...shown.map((e) =>
          line(
            `${e.whole || e.change > 0 ? entryTitle(e, person.name) : 'You paid'}, ${formatShortDate(e.txn.date)}`,
            e.change,
          ),
        ),
      ].join('\n');
    });
  return `Hi ${person.name}, your part of our shared costs comes to ${blocks.join('\n\nand ')}`;
}
