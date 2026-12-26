import type { Id, LocalDate, MinorUnits } from '../model/common';
import type { RecurringItem } from '../model/recurring';
import type { ShareSplit, Sharing, SharingRule } from '../model/sharing';
import type { Transaction } from '../model/transaction';
import { addDays, daysBetween } from '../dates/dates';
import { moneyBackPlace, reportTreatment, type TreatmentContext } from '../policy/treatment';
import { divide, whyNotShared } from './divide';
import { splitOf, type PersonAccount, type SharedCosts, type SharedPurchase } from './ledger';

/**
 * What the app does by itself about shared costs: dividing new purchases that
 * a standing choice covers, knowing a payment from someone who owes you, and
 * asking about a shop only where something was shared before.
 */

/** A shop's name whatever the branch: small letters, no numbers. "7-Eleven 1204" and "7-Eleven" are one. */
export function shopKey(name: string): string {
  const small = name.toLowerCase();
  const words = small
    .replace(/[^\p{L}&']+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // A name of numbers only still has to be told apart.
  return words || small.replace(/\s+/g, ' ').trim();
}

/** The standing choice for a purchase. One for the shop goes before one for the card. */
export function ruleFor(
  txn: Pick<Transaction, 'name' | 'accountId' | 'date'>,
  rules: readonly SharingRule[],
): SharingRule | null {
  const key = shopKey(txn.name);
  const covers = (r: SharingRule) =>
    r.since <= txn.date && (r.on === 'shop' ? shopKey(r.match) === key : r.match === txn.accountId);
  return (
    rules.find((r) => r.on === 'shop' && covers(r)) ??
    rules.find((r) => r.on === 'account' && covers(r)) ??
    null
  );
}

/**
 * The name each bill's charges go under, by the bill's id. It is the bill's
 * own name for one the app found, and can be another for one typed by hand.
 */
export function billNames(
  items: readonly Pick<RecurringItem, 'id' | 'name'>[],
  /** Newest first. */
  transactions: readonly Transaction[],
): ReadonlyMap<Id, string> {
  const names = new Map<Id, string>();
  for (const t of transactions)
    if (t.recurringId !== null && t.splitParentId === null && !names.has(t.recurringId))
      names.set(t.recurringId, t.name);
  for (const item of items) if (!names.has(item.id)) names.set(item.id, item.name);
  return names;
}

/** The standing choice that divides a bill, if there is one. Income is never divided. */
export function ruleForBill(
  item: Pick<RecurringItem, 'accountId' | 'expectedAmount' | 'kind'>,
  /** What its charges are called: see billNames. */
  name: string,
  rules: readonly SharingRule[],
  today: LocalDate,
): SharingRule | null {
  if (item.expectedAmount >= 0 || item.kind === 'income' || item.kind === 'transfer') return null;
  return ruleFor({ name, accountId: item.accountId ?? '', date: today }, rules);
}

/**
 * Your part of each bill a standing choice divides, by the bill's id. Bills
 * that are all yours are not in it. The bank still takes the whole.
 */
export function billParts(
  items: readonly RecurringItem[],
  rules: readonly SharingRule[],
  costs: Pick<SharedCosts, 'purchases'>,
  transactions: readonly Transaction[],
  today: LocalDate,
): ReadonlyMap<Id, MinorUnits> {
  const parts = new Map<Id, MinorUnits>();
  if (rules.length === 0) return parts;
  const names = billNames(items, transactions);
  for (const item of items) {
    const name = names.get(item.id) ?? item.name;
    const rule = ruleForBill(item, name, rules, today);
    if (!rule) continue;
    // A Worker from before shared costs reads a divided bill's price from your part of it.
    const key = shopKey(name);
    const isPart = [...costs.purchases.values()].some(
      (p) => p.myAmount === item.expectedAmount && shopKey(p.whole.name) === key,
    );
    const mine = isPart ? item.expectedAmount : divide(item.expectedAmount, rule.split).mine;
    if (mine !== item.expectedAmount) parts.set(item.id, mine);
  }
  return parts;
}

/** Bills as they count for you: a shared one at your part of it. */
export const asMine = (
  items: readonly RecurringItem[],
  parts: ReadonlyMap<Id, MinorUnits>,
): readonly RecurringItem[] =>
  parts.size === 0
    ? items
    : items.map((item) => {
        const mine = parts.get(item.id);
        return mine === undefined ? item : { ...item, expectedAmount: mine };
      });

export interface PlannedShare {
  txn: Transaction;
  split: ShareSplit;
  /** You shared it by hand while it was pending; otherwise a standing choice covers it. */
  waited: boolean;
}

/** How long a new purchase may wait for its category before it is divided without one. */
export const CATEGORY_WAIT_DAYS = 2;
/** A refund from longer ago has been settled between you, one way or another. */
const REFUND_DAYS = 30;

/** Divided as the purchase was; by its amounts where these make no even split. */
const asDivided = (purchase: SharedPurchase): ShareSplit =>
  splitOf(purchase) ?? {
    mine: Math.abs(purchase.myAmount),
    others: purchase.others.map((o) => ({ person: o.person, weight: Math.abs(o.part.amount) })),
  };

/**
 * Whether a refund is divided the way its purchase is, as sharesToMake does by
 * itself. Once it turns out to be for something else, that goes too. One you
 * divided in another way stays as it is.
 */
export function dividedLike(
  refund: SharedPurchase | undefined,
  purchase: SharedPurchase | undefined,
): boolean {
  if (!refund || !purchase || refund.whole.amount <= 0 || refund.mine.length > 1) return false;
  const { mine, others } = divide(refund.whole.amount, asDivided(purchase));
  const theirs = new Map<Id, MinorUnits>();
  for (const { person, part } of refund.others)
    theirs.set(person, (theirs.get(person) ?? 0) + part.amount);
  const parts = others.filter((o) => o.amount !== 0);
  return (
    mine === refund.myAmount &&
    parts.length === theirs.size &&
    parts.every((o) => theirs.get(o.person) === o.amount)
  );
}

/**
 * The purchases to divide now, and the waiting ones that need nothing more
 * (they are gone, or were split another way meanwhile). A refund goes back to
 * everyone who paid for the purchase. An offer and cash back stay with you,
 * whose card it is.
 */
export function sharesToMake(
  transactions: readonly Transaction[],
  sharing: Sharing,
  costs: Pick<SharedCosts, 'people'> & Partial<Pick<SharedCosts, 'purchases'>>,
  treatment: TreatmentContext,
  today: LocalDate,
): { shares: PlannedShare[]; done: Id[] } {
  const shares: PlannedShare[] = [];
  const done: Id[] = [];
  const known = (split: ShareSplit) => split.others.every((o) => costs.people.has(o.person));

  const waiting = new Map(sharing.waiting.map((w) => [w.transactionId, w.split]));
  const backs = costs.purchases?.size ? (treatment.moneyBackById?.size ?? 0) : 0;
  if (waiting.size === 0 && sharing.rules.length === 0 && backs === 0) return { shares, done };
  const leftAlone = new Set(sharing.leftAlone);
  const found = new Set<Id>();
  for (const txn of transactions) {
    const chosen = waiting.get(txn.id);
    if (chosen) {
      found.add(txn.id);
      if (txn.pending) continue;
      if (whyNotShared(txn) === null && known(chosen))
        shares.push({ txn, split: chosen, waited: true });
      else done.push(txn.id);
      continue;
    }
    if (txn.pending || leftAlone.has(txn.id)) continue;
    const place = moneyBackPlace(txn, treatment);
    if (place) {
      const purchase = place.purchaseId && costs.purchases?.get(place.purchaseId);
      if (!purchase || place.kind !== 'refund' || whyNotShared(txn) !== null) continue;
      if (daysBetween(txn.date, today) > REFUND_DAYS) continue;
      const split = asDivided(purchase);
      if (known(split)) shares.push({ txn, split, waited: false });
      continue;
    }
    const rule = ruleFor(txn, sharing.rules);
    if (!rule || !known(rule.split) || whyNotShared(txn) !== null) continue;
    // Paychecks and cashback on a shared card stay yours; its refunds are shared.
    if (reportTreatment(txn, treatment).kind !== 'spending') continue;
    // Dividing settles the category, so one that has none yet gets a day or two to be sorted.
    const age = daysBetween(txn.createdAt.slice(0, 10), today);
    if (txn.categoryId === null && age < CATEGORY_WAIT_DAYS) continue;
    shares.push({ txn, split: rule.split, waited: false });
  }
  for (const id of waiting.keys()) if (!found.has(id)) done.push(id);
  return { shares, done };
}

/** Purchases at one shop that are looked at to tell whether sharing there is usual. */
const LOOK_BACK = 5;

/**
 * Shops where one of the last few purchases was shared, and how the latest one
 * was divided. A shop drops out by itself after a few in a row that were not.
 */
export function shopsShared(
  /** Newest first. */
  transactions: readonly Transaction[],
  costs: Pick<SharedCosts, 'purchases'>,
): ReadonlyMap<string, ShareSplit> {
  const shops = new Map<string, ShareSplit>();
  if (costs.purchases.size === 0) return shops;
  const wanted = new Set([...costs.purchases.values()].map((p) => shopKey(p.whole.name)));
  const seen = new Map<string, number>();
  for (const t of transactions) {
    if (t.splitParentId !== null || t.amount >= 0 || !t.reviewed) continue;
    const key = shopKey(t.name);
    if (!wanted.has(key) || shops.has(key)) continue;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count > LOOK_BACK) continue;
    const purchase = costs.purchases.get(t.id);
    if (!purchase) continue;
    shops.set(
      key,
      splitOf(purchase) ?? {
        mine: 1,
        others: [...new Set(purchase.others.map((o) => o.person))].map((person) => ({
          person,
          weight: 1,
        })),
      },
    );
  }
  return shops;
}

/** Words banks and apps put around a name, which are not part of it. */
const NOT_A_NAME =
  /\b(zelle|venmo|cash ?app|cashapp|square cash|paypal|apple cash|google pay|gpay|phonepe|paytm|upi|imps|neft|rtgs|interac|e ?transfer|transfer|payment|payments|pmt|pymt|money|received|receive|credit|deposit|instant|online|mobile|realtime|real time|rtp|ach|ppd|web|id|ref|conf|confirmation|number|no|trace|cashout|cash out|from|by|to|on|for|the|bank|account|acct|checking|savings|p2p|via)\b/g;

/** Payments between people, as banks name them. */
const PERSON_TO_PERSON =
  /\b(zelle|venmo|cash ?app|paypal|apple cash|google pay|gpay|phonepe|paytm|upi|imps|neft|interac|e-?transfer|rtp|p2p)\b/;

const letters = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Whose payment it is by the bank's text: "Zelle payment from JANE DOE 0123"
 * gives "jane doe". Null when it names nobody.
 */
export function payerName(text: string): string | null {
  const small = text.toLowerCase().replace(/\s+/g, ' ');
  const clean = (part: string) =>
    letters(letters(part).replace(NOT_A_NAME, ' '))
      .split(' ')
      .filter((w) => w.length > 1);
  // "UPI/CR/412345678901/ASHA RAO/HDFC/...": the first piece with a name in it, after the reference.
  if (/^upi\b/.test(small)) {
    const pieces = small.split(/[/-]/);
    const ref = pieces.findIndex((p) => /^\d{6,}$/.test(p.trim()));
    const name = pieces.slice(ref + 1).map(clean);
    return name.find((words) => words.length > 0)?.join(' ') ?? null;
  }
  // What follows "from" is the name; a number or a reference ends it.
  const after = /\bfrom\b[\s:]*([^\d*#/|,;]+)/.exec(small)?.[1];
  const words = clean(after ?? small);
  return words.length === 0 || words.length > 4 ? null : words.join(' ');
}

export interface Payback {
  person: Id;
  /** Sure enough to do without asking. */
  sure: boolean;
}

/** People round up; a little more than what is owed is still that debt being paid. */
const mostFor = (owed: MinorUnits) => owed + Math.max(100, Math.round(owed / 10));

/** A purchase can post a few days after the friend already paid for it. */
const PAID_EARLY_DAYS = 3;

/**
 * What someone owed when a payment arrived, and still does. A payment from
 * before you shared anything with them was for something else.
 */
function owedThen(account: PersonAccount | undefined, txn: Transaction): MinorUnits {
  const now = account?.owes.get(txn.currency) ?? 0;
  if (!account || now <= 0) return 0;
  const until = addDays(txn.date, PAID_EARLY_DAYS);
  const then = account.entries.reduce(
    (sum, e) => (e.txn.currency === txn.currency && e.txn.date <= until ? sum + e.change : sum),
    0,
  );
  return Math.min(now, then);
}

/**
 * Whether money that came in is someone paying you back. Sure when the name on
 * it is theirs in full, or one you confirmed before, and they owe you about
 * that much. A first name alone, or an amount that is exactly what one person
 * owes, is a question for you.
 */
export function paybackFrom(
  txn: Transaction,
  costs: Pick<SharedCosts, 'people' | 'accounts'>,
  sharing: Pick<Sharing, 'paysAs' | 'leftAlone'>,
): Payback | null {
  if (costs.people.size === 0 || txn.amount <= 0 || txn.reviewed) return null;
  if (whyNotShared(txn) !== null || sharing.leftAlone.includes(txn.id)) return null;
  // You said what this is already.
  if (txn.categorySource === 'user' || txn.userEditedFields.includes('kind')) return null;

  const text = `${txn.rawName} ${txn.name}`;
  const words = new Set(letters(text).split(' '));
  const between = PERSON_TO_PERSON.test(text.toLowerCase());
  const named = (name: string) => {
    const wanted = letters(name).split(' ').filter(Boolean);
    return wanted.length > 0 && wanted.every((w) => words.has(w));
  };

  const byName: { person: Id; full: boolean; owed: MinorUnits }[] = [];
  const byAmount: Id[] = [];
  for (const [id, tag] of costs.people) {
    const account = costs.accounts.get(id);
    const owed = owedThen(account, txn);
    if (owed <= 0) continue;
    const confirmed = (sharing.paysAs[id] ?? []).some(named);
    const own = named(tag.name);
    if (confirmed || (own && (between || letters(tag.name).includes(' '))))
      byName.push({
        person: id,
        full: confirmed || letters(tag.name).includes(' '),
        owed,
      });
    else if (between && (owed === txn.amount || account?.entries[0]?.change === txn.amount))
      byAmount.push(id);
  }
  if (byName.length > 0) {
    const best = byName.sort((a, b) => Number(b.full) - Number(a.full) || b.owed - a.owed)[0]!;
    const alone = byName.filter((n) => n.full === best.full).length === 1;
    return {
      person: best.person,
      sure: best.full && alone && !txn.pending && txn.amount <= mostFor(best.owed),
    };
  }
  return byAmount.length === 1 ? { person: byAmount[0]!, sure: false } : null;
}
