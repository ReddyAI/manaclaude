import type { Account } from '../model/account';
import type { Category } from '../model/category';
import type { CurrencyCode, Id, LocalDate, MinorUnits } from '../model/common';
import {
  ACTIVE_MONEY_BACK_STATUSES,
  type CardRewards,
  type MoneyBack,
  type MoneyBackKind,
} from '../model/moneyBack';
import type { Transaction } from '../model/transaction';
import { daysBetween } from '../dates/dates';

/**
 * Finding the purchase that money came back for. A bank sends an amount, a day
 * and a text for each entry and nothing about offers, so the app goes by the
 * card, the shop's name in the text and the amounts.
 */

/** An offer's money can take this long after the purchase. */
export const MONEY_BACK_DAYS = 120;
/** Expected money that isn't there after this many days gets an alert. */
export const EXPECTED_DAYS = 30;
/** A question about money from longer ago than this isn't worth asking. */
const ASK_DAYS = 60;
/** The bank can date a purchase after the money that came back for it. */
const DATED_LATER_DAYS = 1;
const MOST_LIKELY = 5;

export interface MoneyBackIndex {
  /** What came back or is expected for a purchase, by its id. The oldest first. */
  byPurchase: ReadonlyMap<Id, readonly MoneyBack[]>;
  /** What an entry was settled as: money back for a purchase, or cash back. */
  byCredit: ReadonlyMap<Id, MoneyBack>;
  /** Purchases an entry may be for, the likeliest first. Waiting for your answer. */
  suggestions: ReadonlyMap<Id, readonly MoneyBack[]>;
  /** Entries you said are for no purchase. */
  forNone: ReadonlySet<Id>;
}

const isActive = (m: MoneyBack) => ACTIVE_MONEY_BACK_STATUSES.includes(m.status);

function add<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Lookups for what came back. Amounts are those of the entries where these are given. */
export function indexMoneyBack(
  rows: readonly MoneyBack[],
  entries?: ReadonlyMap<Id, Pick<Transaction, 'amount'>>,
): MoneyBackIndex {
  const byPurchase = new Map<Id, MoneyBack[]>();
  const byCredit = new Map<Id, MoneyBack>();
  const suggestions = new Map<Id, MoneyBack[]>();
  const forNone = new Set<Id>();
  for (const row of rows) {
    const credit = row.creditId === null ? undefined : entries?.get(row.creditId);
    if (entries && row.creditId !== null && !credit) continue;
    const m = credit && credit.amount !== row.amount ? { ...row, amount: credit.amount } : row;
    if (m.status === 'expected' || isActive(m)) {
      if (m.purchaseId !== null) add(byPurchase, m.purchaseId, m);
      if (m.creditId !== null) byCredit.set(m.creditId, m);
    } else if (m.creditId !== null) {
      if (m.status === 'suggested' && m.purchaseId !== null) add(suggestions, m.creditId, m);
      if (m.status === 'rejected' && m.purchaseId === null) forNone.add(m.creditId);
    }
  }
  for (const list of byPurchase.values())
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const [credit, list] of suggestions)
    if (byCredit.has(credit) || forNone.has(credit)) suggestions.delete(credit);
    else list.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || a.id.localeCompare(b.id));
  return { byPurchase, byCredit, suggestions, forNone };
}

/** What has come back for a purchase, and what still should. Both positive. */
export function cameBack(
  purchaseId: Id,
  index: Pick<MoneyBackIndex, 'byPurchase'>,
): { back: MinorUnits; expected: MinorUnits } {
  let back = 0;
  let expected = 0;
  for (const m of index.byPurchase.get(purchaseId) ?? [])
    if (m.status === 'expected') expected += m.amount;
    else back += m.amount;
  return { back, expected };
}

const textOf = (t: Pick<Transaction, 'name' | 'rawName'>) => `${t.rawName} ${t.name}`;

const OFFER_WORDS =
  /\b(offers?|promos?|promotions?|rebates?|rewards?|statement credits?|benefits?)\b/i;
const CASH_BACK_WORDS = /\bcash ?-?back\b|\brewards?\b|\bredemptions?\b|\bredeem(ed)?\b/i;
const REFUND_WORDS = /\b(refund(ed)?|returns?|returned|reversal|reversed|rebates?)\b/i;
/** Paying the card, and money from people. */
const PAYMENT_WORDS =
  /\b(payments?|pmt|pymt|auto ?-?pay|thank you|zelle|venmo|cash ?app|apple cash|google pay|gpay|phonepe|paytm|upi|imps|neft|rtgs|interac|e-?transfer|payroll|salary|direct dep(osit)?|dividends?|interest)\b/i;

/** What a card company's text says it is. Money from a shop is a refund unless something says otherwise. */
export const moneyBackKindOf = (t: Pick<Transaction, 'name' | 'rawName'>): MoneyBackKind =>
  OFFER_WORDS.test(textOf(t)) ? 'offer' : 'refund';

/** "Cash back redemption", as far as a text can say so. */
export const saysCashBack = (t: Pick<Transaction, 'name' | 'rawName'>): boolean =>
  CASH_BACK_WORDS.test(textOf(t));

const wordsIn = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}&]+/gu, ' ')
    .split(' ')
    .filter((w) => w.length > 1);

/** Words that don't tell one shop from another. */
const NOT_A_SHOP = new Set(
  (
    'the and of at in on for a an inc llc ltd co corp com www net store stores shop shops online ' +
    'marketplace market mktp us usa service services purchase card credit credits debit payment ' +
    'fee fees interest cash back offer offers refund refunds return bank transfer deposit statement ' +
    'member membership annual other unknown'
  ).split(' '),
);
/** A card's own name stands in the text of every offer it pays. */
const CARD_COMPANIES = new Set(
  'american express amex chase citi citibank capital one discover wells fargo barclays'.split(' '),
);

/** The words that have to stand in a text for it to name this shop. None when its name says nothing. */
function shopWords(name: string): string[] {
  const words = wordsIn(name).filter((w) => !NOT_A_SHOP.has(w));
  return words.every((w) => CARD_COMPANIES.has(w)) ? [] : words;
}

const isWholePurchase = (t: Transaction, categories: ReadonlyMap<Id, Category>): boolean =>
  t.amount < 0 &&
  t.splitParentId === null &&
  t.kind === 'regular' &&
  !t.pending &&
  !t.excluded &&
  t.transferLinkId === null &&
  (t.categoryId === null || categories.get(t.categoryId)?.kind !== 'transfer');

/** Money that came in and could be for a purchase. */
export function couldBeBack(t: Transaction, categories: ReadonlyMap<Id, Category>): boolean {
  if (t.amount <= 0 || t.splitParentId !== null || t.kind !== 'regular') return false;
  if (t.pending || t.excluded || t.transferLinkId !== null) return false;
  if (PAYMENT_WORDS.test(textOf(t))) return false;
  // You said what it is already.
  const said = t.userEditedFields.includes('categoryId') || t.categorySource === 'user';
  return !(said && t.categoryId !== null && categories.get(t.categoryId)?.kind !== 'expense');
}

export interface LikelyPurchase {
  txn: Transaction;
  /** The shop's name stands in the credit's text. */
  named: boolean;
  /** 0 to 1. */
  score: number;
}

/** Whole purchases by account and by the words of their shop, so a credit is held only against its own. */
class Purchases {
  private readonly byAccount = new Map<Id, Transaction[]>();
  private readonly byWord = new Map<string, Transaction[]>();
  private readonly words = new Map<string, string[]>();

  constructor(
    transactions: readonly Transaction[],
    categories: ReadonlyMap<Id, Category>,
    private readonly index: Pick<MoneyBackIndex, 'byPurchase'>,
    /** What was linked in this very run, on top of the index. */
    private readonly linked: ReadonlyMap<Id, MinorUnits> = new Map(),
  ) {
    for (const t of transactions) {
      if (!isWholePurchase(t, categories)) continue;
      add(this.byAccount, `${t.accountId}|${t.currency}`, t);
      const first = this.wordsOf(t)[0];
      if (first) add(this.byWord, `${t.accountId}|${t.currency}|${first}`, t);
      if (t.merchantId) add(this.byWord, `${t.accountId}|${t.currency}|#${t.merchantId}`, t);
    }
  }

  private wordsOf(t: Transaction): string[] {
    let words = this.words.get(t.name);
    if (!words) this.words.set(t.name, (words = shopWords(t.name)));
    return words;
  }

  /** In time, and with enough left of it that hasn't come back yet. */
  private fits(credit: Transaction, t: Transaction): boolean {
    const days = daysBetween(t.date, credit.date);
    if (days < -DATED_LATER_DAYS || days > MONEY_BACK_DAYS) return false;
    const { back } = cameBack(t.id, this.index);
    return back + (this.linked.get(t.id) ?? 0) + credit.amount <= -t.amount;
  }

  private scored(credit: Transaction, t: Transaction, named: boolean): LikelyPurchase {
    const days = Math.max(0, daysBetween(t.date, credit.date));
    const score =
      (named ? 0.7 : 0.2) +
      (t.amount === -credit.amount ? 0.2 : 0) +
      0.1 * (1 - days / MONEY_BACK_DAYS);
    return { txn: t, named, score: Math.round(score * 100) / 100 };
  }

  /** Purchases whose shop the credit's text names. */
  named(credit: Transaction): LikelyPurchase[] {
    const place = `${credit.accountId}|${credit.currency}|`;
    const words = new Set(wordsIn(textOf(credit)));
    const found = new Set<Transaction>();
    for (const word of words)
      for (const t of this.byWord.get(place + word) ?? [])
        if (this.wordsOf(t).every((w) => words.has(w))) found.add(t);
    if (credit.merchantId)
      for (const t of this.byWord.get(`${place}#${credit.merchantId}`) ?? []) found.add(t);
    return this.inOrder(
      [...found].filter((t) => this.fits(credit, t)).map((t) => this.scored(credit, t, true)),
    );
  }

  /** Every purchase on the card it could be for. */
  all(credit: Transaction): LikelyPurchase[] {
    const named = this.named(credit);
    const known = new Set(named.map((l) => l.txn));
    const rest = (this.byAccount.get(`${credit.accountId}|${credit.currency}`) ?? [])
      .filter((t) => !known.has(t) && this.fits(credit, t))
      .map((t) => this.scored(credit, t, false));
    return [...named, ...this.inOrder(rest)];
  }

  private inOrder(list: LikelyPurchase[]): LikelyPurchase[] {
    return list.sort(
      (a, b) =>
        b.score - a.score ||
        b.txn.date.localeCompare(a.txn.date) ||
        a.txn.id.localeCompare(b.txn.id),
    );
  }
}

/** Purchases a credit could be for, the likeliest first: to pick from by hand. */
export function likelyPurchases(
  credit: Transaction,
  transactions: readonly Transaction[],
  categories: readonly Category[],
  index: Pick<MoneyBackIndex, 'byPurchase'>,
): LikelyPurchase[] {
  const own = transactions.filter((t) => t.accountId === credit.accountId);
  return new Purchases(own, new Map(categories.map((c) => [c.id, c])), index).all(credit);
}

export interface PlannedMoneyBack {
  /** An `expected` row that this credit turns out to be; null for a new one. */
  expectedId: Id | null;
  purchaseId: Id | null;
  creditId: Id;
  kind: MoneyBackKind;
  status: 'auto' | 'suggested';
  amount: MinorUnits;
  currency: CurrencyCode;
  score: number;
}

/**
 * What to link and what to ask about. One clear match is linked: the money you
 * said would come, the only purchase at the shop that the text names, or the
 * only one there that a refund pays back in full. Otherwise up to five likely
 * purchases become the choices of one question. A pair you turned down is never
 * proposed again, and what you said belongs to no purchase is left alone.
 */
export function planMoneyBack(input: {
  transactions: readonly Transaction[];
  accounts: readonly Pick<Account, 'id' | 'type'>[];
  categories: readonly Category[];
  moneyBack: readonly MoneyBack[];
  cardRewards?: Readonly<Record<Id, CardRewards>>;
  today: LocalDate;
}): PlannedMoneyBack[] {
  const categories = new Map(input.categories.map((c) => [c.id, c]));
  const cards = new Set(input.accounts.filter((a) => a.type === 'credit_card').map((a) => a.id));
  const index = indexMoneyBack(input.moneyBack);
  const refused = new Set(
    input.moneyBack
      .filter((m) => m.status === 'rejected' && m.purchaseId !== null)
      .map((m) => `${m.creditId}>${m.purchaseId}`),
  );
  const credits = input.transactions
    .filter(
      (t) =>
        t.amount > 0 &&
        !index.byCredit.has(t.id) &&
        !index.forNone.has(t.id) &&
        couldBeBack(t, categories),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (credits.length === 0) return [];

  const linked = new Map<Id, MinorUnits>();
  const purchases = new Purchases(input.transactions, categories, index, linked);
  const accountOf = new Map(input.transactions.map((t) => [t.id, t]));
  const expected = input.moneyBack.filter((m) => m.status === 'expected' && m.purchaseId !== null);
  const arrived = new Set<Id>();
  const planned: PlannedMoneyBack[] = [];

  const link = (
    credit: Transaction,
    purchaseId: Id | null,
    score: number,
    kind?: MoneyBackKind,
  ) => {
    // Another amount is something else, and what you wait for is still to come.
    const waited = expected.find(
      (m) => m.purchaseId === purchaseId && !arrived.has(m.id) && m.amount === credit.amount,
    );
    if (waited) arrived.add(waited.id);
    if (purchaseId) linked.set(purchaseId, (linked.get(purchaseId) ?? 0) + credit.amount);
    planned.push({
      expectedId: waited?.id ?? null,
      purchaseId,
      creditId: credit.id,
      kind: waited?.kind ?? kind ?? moneyBackKindOf(credit),
      status: 'auto',
      amount: credit.amount,
      currency: credit.currency,
      score,
    });
  };

  for (const credit of credits) {
    const free = (l: LikelyPurchase) => !refused.has(`${credit.id}>${l.txn.id}`);
    const named = purchases.named(credit);

    // Money you said would come, unless the text names another shop.
    const waited = expected.filter((m) => {
      const purchase = accountOf.get(m.purchaseId!);
      return (
        !arrived.has(m.id) &&
        m.amount === credit.amount &&
        purchase?.accountId === credit.accountId &&
        purchase.date <= credit.date &&
        !refused.has(`${credit.id}>${m.purchaseId}`) &&
        (named.length === 0 || named.some((l) => l.txn.id === m.purchaseId))
      );
    });
    if (new Set(waited.map((m) => m.purchaseId)).size === 1) {
      link(credit, waited[0]!.purchaseId, 1);
      continue;
    }

    // Counted in too when you turned one down: it was as good a match as the others.
    const inFull =
      moneyBackKindOf(credit) === 'refund'
        ? named.filter((l) => l.txn.amount === -credit.amount)
        : [];
    const clear = named.length === 1 ? named[0]! : inFull.length === 1 ? inFull[0]! : null;
    if (clear && free(clear)) {
      link(credit, clear.txn.id, clear.score);
      continue;
    }

    if (named.length === 0 && saysCashBack(credit)) {
      if (input.cardRewards?.[credit.accountId]) link(credit, null, 1, 'cash_back');
      continue;
    }
    if (credit.reviewed || index.suggestions.has(credit.id)) continue;
    if (daysBetween(credit.date, input.today) > ASK_DAYS) continue;
    const mayBeBack = cards.has(credit.accountId) || REFUND_WORDS.test(textOf(credit));
    if (named.length === 0 && !mayBeBack) continue;
    const likely = (named.length > 0 ? named : purchases.all(credit)).filter(free);
    for (const l of likely.slice(0, MOST_LIKELY))
      planned.push({
        expectedId: null,
        purchaseId: l.txn.id,
        creditId: credit.id,
        kind: moneyBackKindOf(credit),
        status: 'suggested',
        amount: credit.amount,
        currency: credit.currency,
        score: l.score,
      });
  }
  return planned;
}

// ---------------------------------------------------------------------------
// What you say about it, the same in the app and on the Worker
// ---------------------------------------------------------------------------

/** What money that came in is for. */
export type CreditAnswer =
  | { purchaseId: Id; kind?: 'offer' | 'refund' }
  /** Cash back you took out of a card, or an entry that is for no purchase. */
  | { as: 'cash_back' | 'none' };

/** Why nothing can be said about this entry, or null when it can. */
export function whyNoAnswer(credit: Transaction): string | null {
  if (credit.splitParentId) return 'Choose the whole entry, not a part of its split.';
  if (credit.amount <= 0) return 'Only money that came in can be for a purchase.';
  if (credit.transferLinkId)
    return 'This is one side of a transfer between your accounts. Unlink it first.';
  if (credit.kind !== 'regular')
    return 'This is marked as a transfer or a payment. Change its kind first.';
  return null;
}

/** Why this much can't come back for a purchase, or null when it can. */
export function whyNotBack(
  purchase: Transaction,
  amount: MinorUnits,
  currency: CurrencyCode,
  /** What is stored for the purchase already, without the entry this is about. */
  rows: readonly MoneyBack[],
  /** Money that is still expected takes up room too. */
  expecting = false,
): string | null {
  if (purchase.amount >= 0 || purchase.splitParentId)
    return 'Money can only come back for a purchase.';
  if (purchase.kind !== 'regular' || purchase.transferLinkId)
    return 'That is a transfer or a payment, not a purchase.';
  if (purchase.currency !== currency)
    return 'The purchase is in another currency than the money that came back.';
  const { back, expected } = cameBack(purchase.id, indexMoneyBack(rows));
  return back + (expecting ? expected : 0) + amount > -purchase.amount
    ? 'That is more than the purchase cost.'
    : null;
}

/**
 * What to store when an entry isn't for its purchase after all. The pair is
 * kept as turned down, so it is not proposed again, and money you had said
 * would come is expected as before, counted from the same day.
 */
export function unlinkMoneyBack(row: MoneyBack, now: string): MoneyBack[] {
  return [
    { ...row, status: 'rejected', matchedBy: 'user', expectedAmount: null, updatedAt: now },
    ...stillExpected(row, now),
  ];
}

/** The money that is still to come for a purchase when what arrived for it was something else. */
export function stillExpected(row: MoneyBack, now: string): MoneyBack[] {
  if (!row.expectedAmount || row.purchaseId === null || !isActive(row)) return [];
  return [
    {
      ...row,
      // Always the same one, so doing it twice stores it once.
      id: `${row.id}_again`,
      creditId: null,
      status: 'expected',
      amount: row.expectedAmount,
      matchScore: null,
      matchedBy: 'user',
      expectedAmount: null,
      updatedAt: now,
    },
  ];
}

export interface SettledCredit {
  /** To store in place of the one with its id, or as a new one. */
  row: MoneyBack;
  /** No longer needed: other suggestions, and an expected one that arrived. */
  gone: Id[];
  /**
   * What becomes of the purchase you changed away from, to store: see
   * unlinkMoneyBack.
   */
  refused: MoneyBack[];
  /** The expected money this turned out to be. */
  arrived: MoneyBack | null;
}

/** What an answer makes of the stored rows. */
export function settleCredit(
  credit: Transaction,
  answer: CreditAnswer,
  /** Of the entry, and of the purchase. */
  rows: readonly MoneyBack[],
  { id, now }: { id: Id; now: string },
): SettledCredit {
  const purchaseId = 'purchaseId' in answer ? answer.purchaseId : null;
  const own = rows.filter((m) => m.creditId === credit.id);
  const pair = own.find((m) => m.purchaseId === purchaseId);
  // The same answer again: what it arrived for is settled.
  const before = pair && isActive(pair) ? (pair.expectedAmount ?? null) : null;
  const arrived =
    before !== null || purchaseId === null
      ? null
      : (rows.find(
          (m) =>
            m.status === 'expected' && m.purchaseId === purchaseId && m.amount === credit.amount,
        ) ?? null);
  const row: MoneyBack = {
    id: pair?.id ?? arrived?.id ?? id,
    purchaseId,
    creditId: credit.id,
    kind:
      'as' in answer
        ? 'cash_back'
        : (answer.kind ?? arrived?.kind ?? pair?.kind ?? moneyBackKindOf(credit)),
    status: 'as' in answer && answer.as === 'none' ? 'rejected' : 'confirmed',
    amount: credit.amount,
    currency: credit.currency,
    matchScore: null,
    matchedBy: 'user',
    expectedAmount: arrived?.amount ?? before,
    // The 30 days of expected money go on from here when the two are unlinked.
    createdAt: arrived?.createdAt ?? pair?.createdAt ?? now,
    updatedAt: now,
  };
  return {
    row,
    gone: [
      ...own.filter((m) => m.status === 'suggested' || (m.purchaseId === null && m !== pair)),
      ...(arrived ? [arrived] : []),
    ]
      .map((m) => m.id)
      .filter((x) => x !== row.id),
    refused: own
      .filter((m) => isActive(m) && m.purchaseId !== null && m.id !== row.id)
      .flatMap((m) => unlinkMoneyBack(m, now)),
    arrived,
  };
}

/** Money you know will come for a purchase. */
export const expectedMoney = (
  purchase: Pick<Transaction, 'id' | 'currency'>,
  input: { amount: MinorUnits; kind?: 'offer' | 'refund' },
  { id, now }: { id: Id; now: string },
): MoneyBack => ({
  id,
  purchaseId: purchase.id,
  creditId: null,
  kind: input.kind ?? 'offer',
  status: 'expected',
  amount: input.amount,
  currency: purchase.currency,
  matchScore: null,
  matchedBy: 'user',
  createdAt: now,
  updatedAt: now,
});
