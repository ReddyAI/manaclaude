import type { Tag } from '../model/category';
import type { CurrencyCode, Id, LocalDate, MinorUnits } from '../model/common';
import type { ShareSplit } from '../model/sharing';
import type { Transaction } from '../model/transaction';
import { divide } from './divide';

/**
 * Who owes what, worked out from the transactions and nothing else, so it is
 * the same on every device. A person is a tag whose id starts with
 * PERSON_TAG_PREFIX. A transaction of kind "transfer" with that tag is on
 * their account: their part of something you paid adds to what they owe, and a
 * payment from them takes it off.
 */

export const PERSON_TAG_PREFIX = 'tag_person_';

export const isPersonTag = (tagId: Id): boolean => tagId.startsWith(PERSON_TAG_PREFIX);

/** The people you share costs with, by name. */
export function peopleIn(tags: readonly Tag[]): Tag[] {
  return tags.filter((t) => isPersonTag(t.id)).sort((a, b) => a.name.localeCompare(b.name));
}

/** Tags in the ordinary sense: people are picked in places of their own. */
export const plainTags = (tags: readonly Tag[]): Tag[] => tags.filter((t) => !isPersonTag(t.id));

/** Whose account a transaction is on; null for one that is only yours. */
export function personOn(txn: Transaction): Id | null {
  if (txn.kind !== 'transfer' || txn.isSplitParent) return null;
  return txn.tagIds.find(isPersonTag) ?? null;
}

/** Someone else's part of a purchase you paid. */
export function isSomeonesShare(txn: Transaction): boolean {
  return txn.splitParentId !== null && personOn(txn) !== null;
}

export interface SharedPurchase {
  whole: Transaction;
  /** Your own parts: one, or several when you split it by category too. None when it was all for others. */
  mine: Transaction[];
  /** What it cost you, with the sign of the purchase. */
  myAmount: MinorUnits;
  others: { person: Id; part: Transaction }[];
}

export interface LedgerEntry {
  person: Id;
  /** Their part, or their payment. */
  txn: Transaction;
  /** The purchase it is a part of; null for a payment. */
  whole: Transaction | null;
  /** Above 0 adds to what they owe you. */
  change: MinorUnits;
}

export interface PersonAccount {
  person: Id;
  /** What they owe you, by currency. Below 0 you owe them. A currency that is even is left out. */
  owes: ReadonlyMap<CurrencyCode, MinorUnits>;
  /** Newest first. */
  entries: LedgerEntry[];
}

export interface SharedCosts {
  people: ReadonlyMap<Id, Tag>;
  /** By the whole purchase's id. */
  purchases: ReadonlyMap<Id, SharedPurchase>;
  accounts: ReadonlyMap<Id, PersonAccount>;
}

const NOTHING_SHARED: SharedCosts = {
  people: new Map(),
  purchases: new Map(),
  accounts: new Map(),
};

export function sharedCosts(
  transactions: readonly Transaction[],
  tags: readonly Tag[],
): SharedCosts {
  const people = new Map(peopleIn(tags).map((t) => [t.id, t]));
  if (people.size === 0) return NOTHING_SHARED;

  const shares = new Map<Id, { person: Id; part: Transaction }[]>();
  const payments: { person: Id; txn: Transaction }[] = [];
  for (const t of transactions) {
    const person = personOn(t);
    if (person === null || !people.has(person)) continue;
    if (t.splitParentId === null) payments.push({ person, txn: t });
    else {
      const list = shares.get(t.splitParentId);
      if (list) list.push({ person, part: t });
      else shares.set(t.splitParentId, [{ person, part: t }]);
    }
  }

  const purchases = new Map<Id, SharedPurchase>();
  const own = new Map<Id, Transaction[]>();
  if (shares.size > 0)
    for (const t of transactions) {
      if (t.splitParentId !== null && shares.has(t.splitParentId) && !isSomeonesShare(t)) {
        const list = own.get(t.splitParentId);
        if (list) list.push(t);
        else own.set(t.splitParentId, [t]);
      } else if (t.isSplitParent && shares.has(t.id))
        purchases.set(t.id, { whole: t, mine: [], myAmount: 0, others: shares.get(t.id) ?? [] });
    }
  const inOrder = (a: Transaction, b: Transaction) =>
    a.id.localeCompare(b.id, undefined, { numeric: true });
  for (const p of purchases.values()) {
    p.mine = (own.get(p.whole.id) ?? []).sort(inOrder);
    p.myAmount = p.mine.reduce((sum, t) => sum + t.amount, 0);
    p.others.sort((a, b) => inOrder(a.part, b.part));
  }

  const entries: LedgerEntry[] = payments.map(({ person, txn }) => ({
    person,
    txn,
    whole: null,
    change: -txn.amount,
  }));
  for (const [id, list] of shares)
    for (const { person, part } of list)
      entries.push({
        person,
        txn: part,
        whole: purchases.get(id)?.whole ?? null,
        change: -part.amount,
      });
  entries.sort((a, b) => b.txn.date.localeCompare(a.txn.date) || b.txn.id.localeCompare(a.txn.id));

  const accounts = new Map<Id, PersonAccount>();
  for (const id of people.keys()) {
    const theirs = entries.filter((e) => e.person === id);
    const owes = new Map<CurrencyCode, MinorUnits>();
    for (const e of theirs) {
      const next = (owes.get(e.txn.currency) ?? 0) + e.change;
      if (next === 0) owes.delete(e.txn.currency);
      else owes.set(e.txn.currency, next);
    }
    accounts.set(id, { person: id, owes, entries: theirs });
  }
  return { people, purchases, accounts };
}

/** Day of the last purchase or payment with someone; null when there is none yet. */
export const lastDay = (account: PersonAccount): LocalDate | null =>
  account.entries[0]?.txn.date ?? null;

/**
 * How a purchase was divided, to divide another one the same way: equally, or
 * by whole percentages. Null when the amounts belong to that purchase only,
 * such as $12.50 for someone's shampoo.
 */
export function splitOf(purchase: SharedPurchase): ShareSplit | null {
  if (purchase.mine.length > 1) return null;
  const total = Math.abs(purchase.whole.amount);
  const mine = Math.abs(purchase.myAmount);
  // Someone can have two parts of one purchase, such as their shampoo and half the groceries.
  const theirs = new Map<Id, MinorUnits>();
  for (const o of purchase.others)
    theirs.set(o.person, (theirs.get(o.person) ?? 0) + Math.abs(o.part.amount));
  const others = [...theirs].map(([person, weight]) => ({ person, weight }));
  const parts = [...(mine > 0 ? [mine] : []), ...others.map((o) => o.weight)];
  if (Math.max(...parts) - Math.min(...parts) <= 1)
    return { mine: mine > 0 ? 1 : 0, others: others.map((o) => ({ ...o, weight: 1 })) };

  const percent = (amount: number) => Math.round((amount * 100) / total);
  const split: ShareSplit = {
    mine: percent(mine),
    others: others.map((o) => ({ ...o, weight: percent(o.weight) })),
  };
  if (split.mine + split.others.reduce((sum, o) => sum + o.weight, 0) !== 100) return null;
  const again = divide(total, split);
  const same =
    Math.abs(again.mine - mine) <= 1 &&
    again.others.every((o, i) => Math.abs(o.amount - (others[i]?.weight ?? 0)) <= 1);
  return same ? split : null;
}
