import type { Account } from '../model/account';
import type { Category } from '../model/category';
import type { CurrencyCode, Id, LocalDate, MinorUnits } from '../model/common';
import type { AskAbout } from '../model/settings';
import { NO_SHARING, type ShareSplit, type Sharing } from '../model/sharing';
import {
  ACTIVE_TRANSFER_LINK_STATUSES,
  type Transaction,
  type TransferLink,
} from '../model/transaction';
import { addDays, daysBetween, formatShortDate } from '../dates/dates';
import { formatMoney } from '../money/format';
import { CATEGORY_WAIT_DAYS, paybackFrom, ruleFor, shopKey, shopsShared } from '../sharing/auto';
import { whyNotShared } from '../sharing/divide';
import { personOn, type SharedCosts } from '../sharing/ledger';
import { couldBeBack, type MoneyBackIndex } from './moneyBack';

/**
 * Which entries need a look, and why. Nothing is ever written for one that the
 * app files by itself, so another choice under "What to ask me about" brings
 * entries back. The list to review, the count on Home, the filters, the
 * assistant and the Claude connector all ask here.
 */

/** An AI this sure of a category isn't doubted. */
export const SURE = 0.9;
/** A guess this good will do where you kept the same category the last time. */
export const FAIR = 0.6;
/** An odd amount or a second charge from longer ago is no question any more. */
export const ODD_DAYS = 60;
/** The same amount at the same shop again within this many days. */
export const TWICE_DAYS = 2;
/** How far back the usual amount at a shop is read. */
export const USUAL_DAYS = 400;

export type ReviewReason =
  | 'money_back'
  | 'payback'
  | 'shared'
  | 'transfer'
  | 'twice'
  | 'amount'
  | 'credit'
  | 'no_category'
  | 'doubtful';

export interface ReviewQuestion {
  reason: ReviewReason;
  /** One line that says why it is asked. */
  text: string;
  /** For `money_back`: the purchases it could be for, the likeliest first. */
  purchaseIds?: Id[];
  /** For `shared`: how it was divided last time. */
  split?: ShareSplit;
  /** For `payback`: who it is from. */
  person?: Id;
}

export type ReviewState =
  /** You looked at it, or it is a line of something else. */
  | { state: 'done' }
  /** Waits for you. Without a question it is only new, and you asked to see everything. */
  | { state: 'ask'; question: ReviewQuestion | null }
  /** The bank hasn't settled it, or its category comes with tonight's sorting. */
  | { state: 'waiting' }
  /** The app filed it by itself. */
  | { state: 'filed' };

export interface ReviewBooks {
  /**
   * Newest first. The last `USUAL_DAYS` of them tell what is usual; an older
   * one can be left out unless it waits to be looked at.
   */
  transactions: readonly Transaction[];
  accounts: ReadonlyMap<Id, Pick<Account, 'type'>>;
  categories: ReadonlyMap<Id, Category>;
  links: ReadonlyMap<Id, TransferLink>;
  shared: SharedCosts;
  moneyBack: Pick<MoneyBackIndex, 'byCredit' | 'suggestions' | 'forNone'>;
  sharing?: Sharing;
  askAbout?: AskAbout;
  /** The AI sorts new entries at night, so one without a category gets a day or two. */
  aiSorts: boolean;
  today: LocalDate;
}

export interface Reviewer {
  /** Where one entry stands. */
  of(txn: Transaction): ReviewState;
}

const DONE: ReviewState = { state: 'done' };
const WAITING: ReviewState = { state: 'waiting' };
const FILED: ReviewState = { state: 'filed' };
const ask = (question: ReviewQuestion | null): ReviewState => ({ state: 'ask', question });

/** Less than this above the usual is never worth a question. */
const leastAbove = (currency: CurrencyCode): MinorUnits => (currency === 'INR' ? 1_000_00 : 20_00);
/** This many other purchases tell what is usual at a shop. */
const USUAL_LEAST = 3;

/**
 * The usual amount at a shop when this one is far above it, otherwise null.
 * `others` are the amounts of its other purchases there, without a sign.
 */
export function farAboveUsual(
  amount: MinorUnits,
  currency: CurrencyCode,
  others: readonly MinorUnits[],
): MinorUnits | null {
  if (others.length < USUAL_LEAST) return null;
  const usual = [...others].sort((a, b) => a - b)[Math.floor(others.length / 2)]!;
  const paid = Math.abs(amount);
  return paid > usual * 3 && paid - usual >= leastAbove(currency) ? usual : null;
}

/** "Priya", "Priya and Sam" or "3 people". */
export function namesOf(ids: readonly Id[], people: SharedCosts['people']): string {
  const names = [...new Set(ids)].map((id) => people.get(id)?.name ?? 'Someone');
  return names.length <= 2 ? names.join(' and ') : `${names.length} people`;
}

export function reviewer(books: ReviewBooks): Reviewer {
  const { transactions, shared, moneyBack, today, askAbout = 'unclear' } = books;
  const sharing = books.sharing ?? NO_SHARING;
  const oldestOdd = addDays(today, -ODD_DAYS);

  const linkOf = (t: Transaction) =>
    t.transferLinkId === null ? undefined : books.links.get(t.transferLinkId);
  const isLinked = (t: Transaction) => {
    const link = linkOf(t);
    return link !== undefined && ACTIVE_TRANSFER_LINK_STATUSES.includes(link.status);
  };

  /** Pairs that may be a transfer: the sides money left, and where it may have arrived. */
  let pairs: { out: ReadonlySet<Id>; in: ReadonlySet<Id> } | undefined;
  const maybeMoved = (t: Transaction): 'out' | 'in' | null => {
    if (!pairs) {
      const suggested = [...books.links.values()].filter((l) => l.status === 'suggested');
      const ids = new Set(suggested.flatMap((l) => [l.outTransactionId, l.inTransactionId]));
      const open = new Set(
        transactions.filter((x) => ids.has(x.id) && !x.reviewed).map((x) => x.id),
      );
      pairs = {
        out: new Set(suggested.map((l) => l.outTransactionId)),
        in: new Set(
          suggested.filter((l) => open.has(l.outTransactionId)).map((l) => l.inTransactionId),
        ),
      };
    }
    return pairs.out.has(t.id) ? 'out' : pairs.in.has(t.id) ? 'in' : null;
  };

  /** A charge the bank has settled, as it stands on the statement. */
  const isCharge = (t: Transaction) =>
    t.amount < 0 &&
    t.splitParentId === null &&
    t.kind === 'regular' &&
    !t.pending &&
    !t.excluded &&
    !isLinked(t);

  let shops: Map<string, Transaction[]> | undefined;
  const keys = new Map<string, string>();
  const shopOf = (t: Transaction) => {
    let key = keys.get(t.name);
    if (key === undefined) keys.set(t.name, (key = shopKey(t.name)));
    return `${t.currency}|${key}`;
  };
  /** Everything under the same name, newest first. Read once, when the first entry asks. */
  const entriesAt = (t: Transaction): readonly Transaction[] => {
    if (!shops) {
      shops = new Map();
      for (const other of transactions) {
        if (other.splitParentId !== null || other.pending) continue;
        const list = shops.get(shopOf(other));
        if (list) list.push(other);
        else shops.set(shopOf(other), [other]);
      }
    }
    return shops.get(shopOf(t)) ?? [];
  };
  const otherCharges = (t: Transaction) => entriesAt(t).filter((o) => o.id !== t.id && isCharge(o));

  /** You looked at the last one there and kept this category, or picked it. */
  const keptBefore = (t: Transaction): boolean => {
    const last = entriesAt(t).find(
      (o) =>
        o.reviewed && !o.isSplitParent && o.categoryId !== null && o.amount < 0 === t.amount < 0,
    );
    return last?.categoryId === t.categoryId;
  };

  const cameFirst = (a: Transaction, b: Transaction) =>
    (a.date.localeCompare(b.date) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id)) < 0;
  const isAgain = (t: Transaction, before: Transaction) =>
    t.accountId === before.accountId &&
    t.amount === before.amount &&
    cameFirst(before, t) &&
    daysBetween(before.date, t.date) <= TWICE_DAYS;

  /** The charge this one repeats. Two bus tickets a day are no mistake once you let such a pair pass. */
  const repeats = (t: Transaction): Transaction | undefined => {
    const others = otherCharges(t);
    const before = others.find((o) => isAgain(t, o));
    if (!before) return undefined;
    const same = others.filter((o) => o.accountId === t.accountId && o.amount === t.amount);
    const usual = same.some((o) => o.reviewed && same.some((p) => p !== o && isAgain(o, p)));
    return usual ? undefined : before;
  };

  let sharedShops: ReadonlyMap<string, ShareSplit> | undefined;
  /** Whether to share it, only at a shop where you shared something lately. */
  const sharedBefore = (t: Transaction): ReviewQuestion | null => {
    if (shared.people.size === 0 || t.amount >= 0 || whyNotShared(t) !== null) return null;
    if (sharing.leftAlone.includes(t.id)) return null;
    // It is divided already, as soon as it can be.
    if (sharing.waiting.some((w) => w.transactionId === t.id) || ruleFor(t, sharing.rules))
      return null;
    sharedShops ??= shopsShared(transactions, shared);
    const split = sharedShops.get(shopKey(t.name));
    if (!split || !split.others.every((o) => shared.people.has(o.person))) return null;
    const names = namesOf(
      split.others.map((o) => o.person),
      shared.people,
    );
    return { reason: 'shared', split, text: `Shared with ${names} last time.` };
  };

  const oddCharge = (t: Transaction): ReviewQuestion | null => {
    if (!isCharge(t) || t.date < oldestOdd) return null;
    const before = repeats(t);
    const money = (n: MinorUnits) => formatMoney(Math.abs(n), t.currency);
    if (before)
      return {
        reason: 'twice',
        text: `Charged twice? ${money(t.amount)} went here ${
          before.date === t.date ? 'the same day' : `on ${formatShortDate(before.date, today)}`
        } too.`,
      };
    const from = addDays(t.date, -USUAL_DAYS);
    const usual = farAboveUsual(
      t.amount,
      t.currency,
      otherCharges(t)
        .filter((o) => o.date >= from && o.date <= t.date)
        .map((o) => Math.abs(o.amount)),
    );
    return usual === null
      ? null
      : { reason: 'amount', text: `Far above the usual ${money(usual)} here.` };
  };

  const moneyIn = (t: Transaction): ReviewQuestion | null => {
    const likely = moneyBack.suggestions.get(t.id);
    if (likely?.length)
      return {
        reason: 'money_back',
        text: `Which purchase is this ${formatMoney(t.amount, t.currency)} for?`,
        purchaseIds: likely.flatMap((m) => (m.purchaseId === null ? [] : [m.purchaseId])),
      };
    const payback = paybackFrom(t, shared, sharing);
    if (payback)
      return {
        reason: 'payback',
        person: payback.person,
        text: `Is this ${namesOf([payback.person], shared.people)} paying you back?`,
      };
    if (
      books.accounts.get(t.accountId)?.type === 'credit_card' &&
      t.date >= oldestOdd &&
      !moneyBack.forNone.has(t.id) &&
      couldBeBack(t, books.categories)
    )
      return { reason: 'credit', text: 'Money came in that fits no purchase by itself.' };
    return null;
  };

  /** Whose category counts: your own part of a shared purchase. */
  const sorted = (t: Transaction): readonly Transaction[] =>
    t.isSplitParent ? (shared.purchases.get(t.id)?.mine ?? []) : [t];

  const doubt = (t: Transaction): ReviewQuestion | null => {
    const own = sorted(t);
    if (own.some((o) => o.categoryId === null))
      return { reason: 'no_category', text: 'It has no category yet.' };
    const least = Math.min(
      1,
      ...own.map((o) => {
        if (o.categorySource !== 'ai') return 1;
        const sure = o.aiCategoryConfidence ?? 0;
        return sure < SURE && sure >= FAIR && keptBefore(o) ? 1 : sure;
      }),
    );
    if (least >= SURE) return null;
    return {
      reason: 'doubtful',
      text:
        least > 0
          ? `The AI is only ${Math.round(least * 100)}% sure of the category.`
          : 'The AI is not sure of the category.',
    };
  };

  /** What is unclear about it: a question, that it has to wait, or null when nothing is. */
  const unclear = (t: Transaction): ReviewQuestion | 'waiting' | null => {
    // Whose money it is or where it went is settled, or it counts nowhere.
    if (moneyBack.byCredit.has(t.id) || isLinked(t) || personOn(t) || t.excluded) return null;
    if (t.pending) return 'waiting';
    if (t.amount > 0) {
      const asked = moneyIn(t);
      if (asked) return asked;
    }
    const moved = maybeMoved(t);
    if (moved === 'out')
      return { reason: 'transfer', text: 'This may be money you moved to another account.' };
    // One question for both sides, on the one that money left.
    if (moved === 'in') return 'waiting';
    if (t.kind !== 'regular') return null;
    const category = doubt(t);
    if (
      category?.reason === 'no_category' &&
      books.aiSorts &&
      daysBetween(t.createdAt.slice(0, 10), today) < CATEGORY_WAIT_DAYS
    )
      return 'waiting';
    const odd = sharedBefore(t) ?? oddCharge(t);
    if (odd && category?.reason === 'no_category')
      return { ...odd, text: `${odd.text} It has no category yet either.` };
    return odd ?? category;
  };

  /** Each is worked out once: a list, its count and its filter all ask about the same ones. */
  const known = new Map<Transaction, ReviewState>();
  const stateOf = (t: Transaction): ReviewState => {
    if (t.reviewed || t.splitParentId !== null) return DONE;
    // You split it by hand, so it is settled. One that the app divided by itself is not.
    if (t.isSplitParent && !shared.purchases.has(t.id)) return DONE;
    // The other side of the transfer stands for both.
    if (isLinked(t) && linkOf(t)!.inTransactionId === t.id) return DONE;
    if (askAbout === 'nothing') return FILED;
    const why = unclear(t);
    if (askAbout === 'everything') return ask(why === 'waiting' ? null : why);
    if (why === 'waiting') return WAITING;
    return why ? ask(why) : FILED;
  };
  return {
    of(txn) {
      let state = known.get(txn);
      if (!state) known.set(txn, (state = stateOf(txn)));
      return state;
    },
  };
}
