import {
  ACTIVE_TRANSFER_LINK_STATUSES,
  formatDayHeader,
  formatMoney,
  type Id,
  type LocalDate,
  type MinorUnits,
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
}

export interface TransactionListRow {
  key: string;
  txn: Transaction;
  title: string;
  subtitle: string;
  transfer: TransferLink | null;
  /** The row stands for only this much of the split. */
  part?: MatchedPart;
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
  const categoryId = part ? part.categoryId : txn.categoryId;
  const category = categoryId ? lookups.categoriesById.get(categoryId) : undefined;
  const parts = [category?.name ?? 'Uncategorized', account?.name].filter((p): p is string =>
    Boolean(p),
  );
  if (txn.pending) parts.unshift('Pending');
  if (part) parts.unshift(`Part of ${formatMoney(Math.abs(txn.amount), txn.currency)}`);
  else if (txn.isSplitParent) parts.unshift('Split');
  return { key: txn.id, txn, title: txn.name, subtitle: parts.join(' · '), transfer: null, part };
}

/** Lists describe every row again after a change; most of them say the same as before. */
export function sameRow(a: TransactionListRow, b: TransactionListRow): boolean {
  return (
    a.txn === b.txn &&
    a.title === b.title &&
    a.subtitle === b.subtitle &&
    a.transfer === b.transfer &&
    a.part?.amount === b.part?.amount &&
    a.part?.categoryId === b.part?.categoryId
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
