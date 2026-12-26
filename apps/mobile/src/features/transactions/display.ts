import {
  ACTIVE_TRANSFER_LINK_STATUSES,
  cameBack,
  formatDayHeader,
  formatMoney,
  formatShortDate,
  personOn,
  type Id,
  type LocalDate,
  type MinorUnits,
  type SharedPurchase,
  type Tag,
  type Transaction,
  type TransferLink,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';

/**
 * How transactions appear in lists (session A owns this file).
 * A linked transfer is one row: the "out" side, labelled "From to To".
 */

/** The parts of a split that belong in a list, when some of them don't. */
export interface MatchedPart {
  amount: MinorUnits;
  /** Of the biggest one. */
  categoryId: Id | null;
  /** Whose they are, when a filter asks for what other people owe. */
  people?: readonly Id[];
}

export interface TransactionListRow {
  key: string;
  txn: Transaction;
  title: string;
  subtitle: string;
  transfer: TransferLink | null;
  /** The row stands for only this much of the split. */
  part?: MatchedPart;
  /** What the amount is when it isn't all of the purchase, or isn't yours: "Your share of $100.00". */
  about?: string;
  /** Money on this person's account: a payment from them, or something bought for them. */
  person?: Tag;
  /** Not your spending or income, so the amount has no colour. */
  neutral?: boolean;
  /** Waits for you to look at it. */
  toReview?: boolean;
  /** Of a neutral row that is about no other person. */
  icon?: 'undo-2' | 'hand-coins';
}

export type TransactionListItem =
  | { type: 'header'; key: string; title: string; date: LocalDate }
  | ({ type: 'row' } & TransactionListRow);

const LINK_KIND_LABEL: Record<TransferLink['kind'], string> = {
  transfer: 'Transfer',
  card_payment: 'Card payment',
  loan_payment: 'Loan payment',
  investment_contribution: 'Investment contribution',
  atm_withdrawal: 'Cash withdrawal',
};

/** Sort order of every transaction list: newest date first, then id. */
export function compareNewestFirst(a: Transaction, b: Transaction): number {
  return a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date);
}

/** The link the matcher suggested but nobody confirmed yet. */
export function suggestedLink(txn: Transaction, lookups: Lookups): TransferLink | null {
  if (!txn.transferLinkId) return null;
  const link = lookups.linksById.get(txn.transferLinkId);
  return link?.status === 'suggested' ? link : null;
}

export function activeLink(txn: Transaction, lookups: Lookups): TransferLink | null {
  if (!txn.transferLinkId) return null;
  const link = lookups.linksById.get(txn.transferLinkId);
  return link && ACTIVE_TRANSFER_LINK_STATUSES.includes(link.status) ? link : null;
}

/** Lists hide split children and the "in" side of a linked transfer. */
export function isListed(txn: Transaction, lookups: Lookups): boolean {
  if (txn.splitParentId) return false;
  const link = activeLink(txn, lookups);
  return !(link && link.inTransactionId === txn.id);
}

/** "Everyday Checking to High-Yield Savings" */
export function transferTitle(link: TransferLink, lookups: Lookups): string {
  const from = lookups.transactionsById.get(link.outTransactionId);
  const to = lookups.transactionsById.get(link.inTransactionId);
  const fromName = from ? lookups.accountsById.get(from.accountId)?.name : undefined;
  const toName = to ? lookups.accountsById.get(to.accountId)?.name : undefined;
  return `${fromName ?? 'Account'} to ${toName ?? 'account'}`;
}

/** On one account's own page: "To High-Yield Savings", or "From" it on the other side. */
function ownTransferTitle(txn: Transaction, link: TransferLink, lookups: Lookups): string {
  const out = link.outTransactionId === txn.id;
  const other = lookups.transactionsById.get(out ? link.inTransactionId : link.outTransactionId);
  const name = other ? lookups.accountsById.get(other.accountId)?.name : undefined;
  return `${out ? 'To' : 'From'} ${name ?? 'another account'}`;
}

/** "Sam", "Sam and Priya" or "3 people". */
export function peopleText(ids: readonly Id[], lookups: Pick<Lookups, 'shared'>): string {
  const names = [...new Set(ids)].map((id) => lookups.shared.people.get(id)?.name ?? 'Someone');
  return names.length <= 2 ? names.join(' and ') : `${names.length} people`;
}

const biggest = (list: readonly Transaction[]) =>
  list.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));

/** Your own part of a shared purchase, for its category and tags. Null when there is none, or several. */
export function ownPart(txn: Transaction, lookups: Pick<Lookups, 'shared'>): Transaction | null {
  const mine = lookups.shared.purchases.get(txn.id)?.mine;
  return mine?.length === 1 ? mine[0]! : null;
}

/** The transaction a picked category goes on; null where a row has no category of its own. */
export function categoryTarget(txn: Transaction, lookups: Lookups): Transaction | null {
  if (activeLink(txn, lookups) || personOn(txn)) return null;
  return txn.isSplitParent ? ownPart(txn, lookups) : txn;
}

/** The purchase that a whole entry came back for, if it is here. */
export function moneyBackPurchase(
  txn: Transaction,
  lookups: Pick<Lookups, 'moneyBack' | 'transactionsById'>,
): Transaction | undefined {
  const id = lookups.moneyBack.byCredit.get(txn.id)?.purchaseId;
  return id ? lookups.transactionsById.get(id) : undefined;
}

/** What a purchase came to for you, after what came back for it. */
export interface Cost {
  /** With the sign of the purchase. */
  amount: MinorUnits;
  /** Offers and refunds: your part of them on a shared purchase. */
  back: MinorUnits;
  /** Still to come, whole. */
  expected: MinorUnits;
  /** What the card will pay, about. */
  cashBack: MinorUnits;
  /** Cash back is switched on, so it is off the amount too. */
  lessCashBack: boolean;
}

export function costOf(
  txn: Transaction,
  lookups: Pick<Lookups, 'moneyBack' | 'shared' | 'treatment'>,
): Cost {
  const { moneyBack, treatment } = lookups;
  const { expected } = cameBack(txn.id, moneyBack);
  const mine = lookups.shared.purchases.get(txn.id)?.mine;
  const back = mine
    ? mine.reduce((sum, t) => sum + (moneyBack.back.get(t.id) ?? 0), 0)
    : (moneyBack.came.get(txn.id) ?? 0);
  const cashBack = moneyBack.cashBack.get(txn.id) ?? 0;
  const lessCashBack = cashBack > 0 && treatment.policies.cashBack === 'reduce_category';
  const paid = mine ? mine.reduce((sum, t) => sum + t.amount, 0) : txn.amount;
  return {
    amount: paid + back + (lessCashBack ? cashBack : 0),
    back,
    expected,
    cashBack,
    lessCashBack,
  };
}

/** "$60.00, $10.00 back", as it stands beside what the purchase cost. */
function backText(txn: Transaction, cost: Cost, first?: string): string | undefined {
  const money = (n: MinorUnits) => formatMoney(Math.abs(n), txn.currency);
  const parts = [
    ...(cost.back > 0 ? [`${money(cost.back)} back`] : []),
    ...(cost.lessCashBack ? [`about ${money(cost.cashBack)} cash back`] : []),
    ...(cost.expected > 0 ? [`${money(cost.expected)} back expected`] : []),
  ];
  return parts.length > 0 ? [...(first ? [first] : []), ...parts].join(', ') : undefined;
}

/** What a row says about a purchase shared with others, and which part of it is shown. */
function describeShared(
  shared: SharedPurchase,
  lookups: Lookups,
  own: boolean,
): Pick<TransactionListRow, 'part' | 'about' | 'neutral'> {
  const { whole, mine, myAmount, others } = shared;
  const total = formatMoney(Math.abs(whole.amount), whole.currency);
  const names = peopleText(
    others.map((o) => o.person),
    lookups,
  );
  if (mine.length === 0)
    return { about: `${whole.amount < 0 ? 'For' : 'From'} ${names}`, neutral: true };
  const { categoryId } = biggest(mine);
  // An account's own list has to add up to its balance, so there the whole charge shows.
  if (own)
    return {
      part: { amount: whole.amount, categoryId },
      about: `Shared, yours is ${formatMoney(Math.abs(myAmount), whole.currency)}`,
    };
  return { part: { amount: myAmount, categoryId }, about: `Your share of ${total}` };
}

export function describeTransaction(
  txn: Transaction,
  lookups: Lookups,
  /** true in one account's own list, which need not repeat the account's name on every row. */
  own = false,
  /** What of a split belongs in this list, when it isn't all of it. */
  part?: MatchedPart,
): TransactionListRow {
  const link = activeLink(txn, lookups);
  if (link) {
    return {
      key: txn.id,
      txn,
      title: own ? ownTransferTitle(txn, link, lookups) : transferTitle(link, lookups),
      subtitle: LINK_KIND_LABEL[link.kind],
      transfer: link,
    };
  }
  const account = own ? undefined : lookups.accountsById.get(txn.accountId);
  const row: TransactionListRow = {
    key: txn.id,
    txn,
    title: txn.name,
    subtitle: '',
    transfer: null,
    part,
    toReview: lookups.review.of(txn).state === 'ask',
  };
  const personId = personOn(txn);
  const person = personId ? lookups.shared.people.get(personId) : undefined;
  const shared = lookups.shared.purchases.get(txn.id);
  if (part?.people) {
    const total = formatMoney(Math.abs(txn.amount), txn.currency);
    row.about =
      part.people.length === 1
        ? `${peopleText(part.people, lookups)}'s share of ${total}`
        : `Their share of ${total}`;
    row.neutral = true;
  } else if (part) row.about = `Part of ${formatMoney(Math.abs(txn.amount), txn.currency)}`;
  else if (person) {
    row.about = txn.amount > 0 ? `${person.name} paid you back` : `On ${person.name}'s account`;
    row.person = person;
    row.neutral = true;
  } else if (shared) Object.assign(row, describeShared(shared, lookups, own));
  else if (txn.isSplitParent) row.about = 'Split';
  if (!part && !person) describeMoneyBack(row, lookups, own);

  const categoryId = row.part ? row.part.categoryId : txn.categoryId;
  const category = categoryId ? lookups.categoriesById.get(categoryId) : undefined;
  row.subtitle = [
    txn.pending ? 'Pending' : undefined,
    row.about,
    // Money on someone's account is in none of your categories.
    row.neutral ? undefined : (category?.name ?? 'Uncategorized'),
    account?.name,
  ]
    .filter(Boolean)
    .join(' · ');
  return row;
}

/** Says on the row what came back for a purchase, or what an entry came back for. */
function describeMoneyBack(row: TransactionListRow, lookups: Lookups, own: boolean): void {
  const { txn } = row;
  const { byCredit, byPurchase, cashBack } = lookups.moneyBack;
  if (txn.amount > 0) {
    const settled = byCredit.get(txn.id);
    if (!settled) return;
    const purchase = moneyBackPurchase(txn, lookups);
    if (settled.purchaseId !== null && !purchase) return;
    row.about = purchase
      ? `Back for ${purchase.name}, ${formatShortDate(purchase.date)}`
      : 'Cash back you took out';
    row.neutral = true;
    row.icon = purchase ? 'undo-2' : 'hand-coins';
    return;
  }
  if (!byPurchase.has(txn.id) && !cashBack.has(txn.id)) return;
  const cost = costOf(txn, lookups);
  // An account's own list has to add up to its balance.
  if (own || cost.amount === (row.part?.amount ?? txn.amount)) {
    row.about = [row.about, backText(txn, cost)].filter(Boolean).join(' · ') || undefined;
    return;
  }
  row.about = backText(txn, cost, row.about ?? formatMoney(Math.abs(txn.amount), txn.currency));
  row.part = { amount: cost.amount, categoryId: row.part ? row.part.categoryId : txn.categoryId };
}

/** Lists describe every row again after a change; most of them say the same as before. */
export function sameRow(a: TransactionListRow, b: TransactionListRow): boolean {
  return (
    a.txn === b.txn &&
    a.title === b.title &&
    a.subtitle === b.subtitle &&
    a.transfer === b.transfer &&
    a.part?.amount === b.part?.amount &&
    a.part?.categoryId === b.part?.categoryId &&
    a.about === b.about &&
    a.icon === b.icon &&
    a.toReview === b.toReview &&
    a.person === b.person
  );
}

/** Day-grouped items for FlashList. `transactions` must be sorted newest first. */
export function groupByDay(
  transactions: readonly Transaction[],
  lookups: Lookups,
  today: string,
  options: {
    /** One account's list shows both sides of a transfer; the combined list shows it once. */
    bothSides?: boolean;
    /** Splits of which only some parts belong in the list (see findTransactions). */
    partial?: ReadonlyMap<Id, MatchedPart>;
  } = {},
): TransactionListItem[] {
  const items: TransactionListItem[] = [];
  let currentDay = '';
  for (const t of transactions) {
    if (options.bothSides ? t.splitParentId : !isListed(t, lookups)) continue;
    if (t.date !== currentDay) {
      currentDay = t.date;
      items.push({
        type: 'header',
        key: `h_${t.date}`,
        title: formatDayHeader(t.date, today),
        date: t.date,
      });
    }
    items.push({
      type: 'row',
      ...describeTransaction(t, lookups, options.bothSides, options.partial?.get(t.id)),
    });
  }
  return items;
}
