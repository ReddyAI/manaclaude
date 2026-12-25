import type { Id, IsoDateTime, LocalDate, MinorUnits } from '../model/common';
import type { ChargeMatch, RecurringHandField, RecurringItem } from '../model/recurring';
import type { Transaction } from '../model/transaction';
import { merchantKey } from '../import/merchant';
import { shopKey } from '../sharing/auto';
import { scheduledDate } from './recurring';

/**
 * The charges of bills, subscriptions and pay: which transaction belongs to
 * which, what one looks like after its newest charge, and what changes when
 * you tie a charge to it or take one off. The phone and the Worker both use
 * this, so sample data behaves as your own does.
 */

/** Amounts up to a quarter apart are still the same price. */
export const isAbout = (amount: MinorUnits, price: MinorUnits): boolean =>
  Math.sign(amount) === Math.sign(price) && Math.abs(amount - price) <= Math.abs(price) / 4;

/** Whether you tied charges of this name (see merchantKey) and amount to a bill. */
export const matchCovers = (match: ChargeMatch, key: string, amount: MinorUnits): boolean =>
  match.name === key && (match.about === undefined || isAbout(amount, match.about));

/** You said yourself which bill this is part of, or that it is part of none. */
export const isTiedByHand = (t: Pick<Transaction, 'userEditedFields'>): boolean =>
  t.userEditedFields.includes('recurringId');

/** Something a bill can be charged with: the bank's own line, never a part of one you divided. */
export const canBeCharge = (
  t: Pick<Transaction, 'splitParentId' | 'transferLinkId' | 'excluded' | 'amount' | 'kind'>,
): boolean =>
  t.kind === 'regular' &&
  t.splitParentId === null &&
  t.transferLinkId === null &&
  !t.excluded &&
  t.amount !== 0;

/** Money in for income, money out for bills, in the bill's currency. */
export const goesThatWay = (
  item: Pick<RecurringItem, 'currency' | 'expectedAmount'>,
  t: Pick<Transaction, 'currency' | 'amount'>,
): boolean =>
  item.currency === t.currency && Math.sign(item.expectedAmount) === Math.sign(t.amount);

/** Every word of `inner` is a word of `outer` (both already normalized). */
export function wordsWithin(inner: string, outer: string): boolean {
  const words = inner.split(' ').filter(Boolean);
  if (words.length === 0) return false;
  const have = new Set(outer.split(' ').filter(Boolean));
  return words.every((w) => have.has(w));
}

/**
 * Whether an amount can be this bill's. One that changes every time still
 * isn't anything: a third to three times the usual.
 */
export function fitsPrice(
  item: Pick<RecurringItem, 'expectedAmount' | 'isVariable'>,
  amount: MinorUnits,
): boolean {
  if (!item.isVariable) return isAbout(amount, item.expectedAmount);
  const usual = Math.abs(item.expectedAmount);
  return Math.abs(amount) * 3 >= usual && Math.abs(amount) <= usual * 3;
}

const oldestFirst = (a: Transaction, b: Transaction) =>
  a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

/** Whether what you set for a field still stands after a charge on this day. */
export function stillHeld(
  item: Pick<RecurringItem, 'edits'>,
  field: RecurringHandField,
  lastCharge: LocalDate,
): boolean {
  const edit = item.edits?.find((e) => e.field === field);
  if (!edit) return false;
  return field === 'frequency' || field === 'isVariable' || lastCharge <= edit.on;
}

/** What the bank calls a bill's charges: the newest of these, or the name the app found it by. */
function bankName(item: RecurringItem, charges: readonly Transaction[]): string {
  let newest: Transaction | undefined;
  for (const t of charges) if (!newest || t.date > newest.date) newest = t;
  if (newest) return merchantKey(newest.rawName);
  return item.detectedBy === 'user' ? '' : merchantKey(item.name);
}

/**
 * The names a bill goes by after its newest charge. When that one is on another
 * account, the name it had on the old one is kept, as a bill is looked up by its
 * account. A rule for one price follows the price.
 */
export function matchesAfter(
  item: RecurringItem,
  last: Transaction,
  /** The bill's charges so far. */
  charges: readonly Transaction[],
): ChargeMatch[] | undefined {
  const moved = item.accountId !== null && item.accountId !== last.accountId;
  const matches = moved
    ? withName(
        item.matches,
        bankName(
          item,
          charges.filter((t) => t.accountId === item.accountId),
        ),
      )
    : item.matches;
  if (!matches?.some((m) => m.about !== undefined && m.about !== last.amount)) return matches;
  const name = merchantKey(last.rawName);
  return matches.map((m) =>
    m.about !== undefined && matchCovers(m, name, last.amount) ? { ...m, about: last.amount } : m,
  );
}

function withName(matches: ChargeMatch[] | undefined, name: string): ChargeMatch[] | undefined {
  return !name || matches?.some((m) => m.name === name && m.about === undefined)
    ? matches
    : [...(matches ?? []), { name }];
}

/**
 * A bill as its charges leave it: the last one, what the next will be and
 * when. What you set yourself since the last charge stays.
 */
export function billFromCharges(
  item: RecurringItem,
  charges: readonly Transaction[],
): RecurringItem {
  const history = [...charges].sort(oldestFirst);
  const last = history.at(-1);
  if (!last) return { ...item, lastDate: null, priceHistory: [] };
  const matches = matchesAfter(item, last, history);
  return {
    ...item,
    accountId: last.accountId,
    expectedAmount: stillHeld(item, 'expectedAmount', last.date)
      ? item.expectedAmount
      : last.amount,
    lastDate: last.date,
    nextDueDate: stillHeld(item, 'nextDueDate', last.date)
      ? item.nextDueDate
      : scheduledDate(last.date, item.frequency, 1, history),
    priceHistory: history.map((t) => ({ date: t.date, amount: t.amount })),
    ...(item.edits ? { edits: item.edits.filter((e) => stillHeld(item, e.field, last.date)) } : {}),
    ...(matches ? { matches } : {}),
  };
}

/** What you can change on a bill, subscription or pay yourself. */
export type BillFields = Partial<
  Pick<
    RecurringItem,
    | 'name'
    | 'kind'
    | 'frequency'
    | 'expectedAmount'
    | 'accountId'
    | 'categoryId'
    | 'nextDueDate'
    | 'isVariable'
    | 'decision'
    | 'status'
  >
>;

/** The fields a new charge would change back, so the day you set one is noted. */
const HELD: readonly RecurringHandField[] = [
  'frequency',
  'expectedAmount',
  'nextDueDate',
  'isVariable',
];

/** A bill with what you changed on it. Only fields that differ count as set by you. */
export function editedBill(
  item: RecurringItem,
  fields: BillFields,
  /** Its charges, in any order. */
  charges: readonly Transaction[],
  today: LocalDate,
): RecurringItem {
  const next: RecurringItem = { ...item, ...fields };
  if (fields.status === 'cancelled') next.decision = 'cancel';
  const set = HELD.filter((f) => f in fields && next[f] !== item[f]);
  // How often it comes moves the next one too, unless you picked that day.
  if (
    set.includes('frequency') &&
    !set.includes('nextDueDate') &&
    item.lastDate !== null &&
    !stillHeld(item, 'nextDueDate', item.lastDate)
  )
    next.nextDueDate = scheduledDate(item.lastDate, next.frequency, 1, item.priceHistory);
  if (set.length > 0)
    next.edits = [
      ...(item.edits ?? []).filter((e) => !set.includes(e.field)),
      ...set.map((field) => ({ field, on: today })),
    ];
  // Its charges are found by its name in its account. Once either is changed,
  // they need the bank's own name to go by.
  if (next.name !== item.name || next.accountId !== item.accountId) {
    const matches = withName(item.matches, bankName(item, charges));
    if (matches) next.matches = matches;
  }
  return next;
}

/** The charges of each bill by its id, newest first. Bills without any are not in it. */
export type BillCharges = ReadonlyMap<Id, readonly Transaction[]>;

/** Remembers an answer by its text: a few hundred shops make up thousands of transactions. */
function remember<T>(compute: (text: string) => T): (text: string) => T {
  const known = new Map<string, T>();
  return (text) => {
    let value = known.get(text);
    if (value === undefined) known.set(text, (value = compute(text)));
    return value;
  };
}

function addTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Which charges each bill has had: those tied to it, and newer ones at the
 * same shop in the same account, which the nightly run has yet to tie.
 */
export function billCharges(
  items: readonly RecurringItem[],
  /** Newest first. */
  transactions: readonly Transaction[],
): BillCharges {
  const charges = new Map<Id, Transaction[]>();
  if (items.length === 0) return charges;
  const known = new Set(items.map((item) => item.id));

  // What each bill's charges are called: as its newest tied one is, or by the bill's own name.
  const names = new Map<Id, string>();
  for (const t of transactions)
    if (t.recurringId !== null && t.splitParentId === null && !names.has(t.recurringId))
      names.set(t.recurringId, t.name);
  const shop = remember(shopKey);
  const bank = remember(merchantKey);
  const byShop = new Map<string, RecurringItem[]>();
  // One added by hand has a person's name for it until its first charge is tied.
  const handmade = new Map<Id, RecurringItem[]>();
  const withRules: RecurringItem[] = [];
  for (const item of items) {
    if (item.matches?.length) withRules.push(item);
    if (item.accountId === null) continue;
    addTo(byShop, `${item.accountId}|${shop(names.get(item.id) ?? item.name)}`, item);
    if (item.detectedBy === 'user' && !names.has(item.id)) addTo(handmade, item.accountId, item);
  }

  for (const t of transactions) {
    if (t.recurringId !== null) {
      if (t.splitParentId === null && known.has(t.recurringId)) addTo(charges, t.recurringId, t);
      continue;
    }
    if (!canBeCharge(t) || isTiedByHand(t)) continue;
    const fits = (item: RecurringItem) => goesThatWay(item, t) && fitsPrice(item, t.amount);
    const owner =
      byShop.get(`${t.accountId}|${shop(t.name)}`)?.find(fits) ??
      withRules.find(
        (item) =>
          goesThatWay(item, t) &&
          item.matches!.some((m) => matchCovers(m, bank(t.rawName), t.amount)),
      ) ??
      handmade
        .get(t.accountId)
        ?.find((item) => fits(item) && wordsWithin(bank(item.name), bank(t.rawName)));
    if (owner) addTo(charges, owner.id, t);
  }
  return charges;
}

/**
 * The bills as they are now. One charged since the backend last looked gets its
 * next date and amount from that charge; the others are the same objects.
 */
export function billsNow(
  items: readonly RecurringItem[],
  charges: BillCharges,
): readonly RecurringItem[] {
  let changed = false;
  const now = items.map((item) => {
    const list = charges.get(item.id);
    const newest = list?.[0];
    if (!list || !newest || (item.lastDate !== null && newest.date <= item.lastDate)) return item;
    changed = true;
    return billFromCharges(item, list);
  });
  return changed ? now : items;
}

/** Whether others like the charge you tie come along: none, all of that name, or those of about that amount. */
export type Alike = 'none' | 'all' | 'about';

/** A bill and the transactions that changed with it. */
export interface BillChange {
  recurring: RecurringItem;
  transactions: Transaction[];
  /** The bill a charge was moved from. */
  left?: RecurringItem;
}

const withBill = (
  t: Transaction,
  id: Id | null,
  byHand: boolean,
  now: IsoDateTime,
): Transaction => ({
  ...t,
  recurringId: id,
  userEditedFields:
    byHand && !isTiedByHand(t) ? [...t.userEditedFields, 'recurringId'] : t.userEditedFields,
  updatedAt: now,
});

/** Why a transaction can't be a charge of this bill, in words for a person. Null when it can. */
export function whyNotCharge(item: RecurringItem, t: Transaction): string | null {
  if (t.splitParentId !== null) return 'This is one part of a divided purchase. Pick the whole.';
  if (t.transferLinkId !== null || t.kind !== 'regular')
    return 'This moves money between your own accounts.';
  if (t.currency !== item.currency) return `This is in ${t.currency}, not ${item.currency}.`;
  if (!goesThatWay(item, t))
    return t.amount > 0 ? 'This is money that came in.' : 'This is money that went out.';
  return null;
}

/** The names of a bill's charges with one more, leaving out those it makes needless. */
function withMatch(matches: readonly ChargeMatch[], match: ChargeMatch): ChargeMatch[] {
  if (match.about === undefined) return [...matches.filter((m) => m.name !== match.name), match];
  const { name, about } = match;
  return matches.some((m) => matchCovers(m, name, about)) ? [...matches] : [...matches, match];
}

/**
 * Ties a charge to a bill by hand, and with `alike` every other one like it,
 * those of before and those to come. Ones you tied elsewhere yourself stay.
 */
export function tieCharge(
  item: RecurringItem,
  charge: Transaction,
  alike: Alike,
  /** The bill's own charges and those without a bill. Any others are left alone. */
  others: readonly Transaction[],
  now: IsoDateTime,
): BillChange {
  const name = merchantKey(charge.rawName);
  const match: ChargeMatch | null =
    alike === 'none' || !name
      ? null
      : alike === 'about'
        ? { name, about: charge.amount }
        : { name };
  const changed = [withBill(charge, item.id, true, now)];
  const own = [...changed];
  const bank = remember(merchantKey);
  for (const t of others) {
    if (t.id === charge.id) continue;
    if (t.recurringId === item.id) {
      if (t.splitParentId === null) own.push(t);
      continue;
    }
    if (
      match &&
      t.recurringId === null &&
      !isTiedByHand(t) &&
      canBeCharge(t) &&
      goesThatWay(item, t) &&
      matchCovers(match, bank(t.rawName), t.amount)
    ) {
      const next = withBill(t, item.id, false, now);
      changed.push(next);
      own.push(next);
    }
  }
  const matches = match ? withMatch(item.matches ?? [], match) : item.matches;
  return {
    recurring: billFromCharges({ ...item, ...(matches ? { matches } : {}) }, own),
    transactions: changed,
  };
}

/** A bill without a charge it had: taken off, or moved to another bill. */
export const billWithout = (
  item: RecurringItem,
  chargeId: Id,
  /** The bill's charges, that one included or not. */
  own: readonly Transaction[],
): RecurringItem =>
  billFromCharges(
    item,
    own.filter((t) => t.id !== chargeId && t.recurringId === item.id && t.splitParentId === null),
  );

/** Takes one charge off a bill for good: the nightly run doesn't tie it again. */
export function untieCharge(
  item: RecurringItem,
  charge: Transaction,
  /** The bill's charges, that one included. */
  own: readonly Transaction[],
  now: IsoDateTime,
): BillChange {
  return {
    recurring: billWithout(item, charge.id, own),
    transactions: [withBill(charge, null, true, now)],
  };
}

/** Forgets a name you tied to a bill, and takes off the charges that came with it. */
export function forgetMatch(
  item: RecurringItem,
  match: ChargeMatch,
  own: readonly Transaction[],
  now: IsoDateTime,
): BillChange {
  const matches = (item.matches ?? []).filter(
    (m) => m.name !== match.name || m.about !== match.about,
  );
  const bank = remember(merchantKey);
  const mine = own.filter((t) => t.recurringId === item.id && t.splitParentId === null);
  const gone = mine.filter((t) => {
    if (isTiedByHand(t)) return false;
    const name = bank(t.rawName);
    return (
      matchCovers(match, name, t.amount) && !matches.some((m) => matchCovers(m, name, t.amount))
    );
  });
  return {
    recurring: billFromCharges(
      { ...item, matches },
      mine.filter((t) => !gone.includes(t)),
    ),
    transactions: gone.map((t) => withBill(t, null, false, now)),
  };
}
