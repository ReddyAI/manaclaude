import {
  formatMoney,
  formatShortDate,
  NO_SHARING,
  paybackFrom,
  personOn,
  ruleFor,
  shopKey,
  shopsShared,
  whyNotShared,
  type CreditAnswer,
  type Id,
  type ShareSplit,
  type Sharing,
  type Transaction,
} from '@manaclaude/shared';
import { memoOn } from '../../data/memo';
import type { Lookups } from '../../data/selectors';
import {
  activeLink,
  describeTransaction,
  isListed,
  peopleText,
  type TransactionListRow,
} from './display';

/**
 * The review queue: unreviewed transactions, least certain first.
 *
 * Confidence is what the AI reported for the category. A transaction without a
 * category is the least certain thing there is (0). A category that came from
 * a rule, the bank or the user has no AI score and counts as certain (1). A
 * linked transfer is as certain as its match.
 */

/** Something about shared costs the app can't settle by itself. */
export type ShareAsk =
  | { kind: 'share'; split: ShareSplit; text: string }
  | { kind: 'payback'; person: Id; text: string };

/** Money came in, and several purchases could be what it is for. */
export interface MoneyBackAsk {
  kind: 'money_back';
  text: string;
  /** The likely purchases first, then that it is for none of them. */
  choices: { key: string; label: string; answer: CreditAnswer }[];
}

export type ReviewAsk = ShareAsk | MoneyBackAsk;

export interface ReviewItem extends TransactionListRow {
  /** Asked under the row, with a button for each answer. The check mark says no, and nothing changes. */
  ask?: ReviewAsk;
  /** 0 to 1. */
  confidence: number;
  /** Skipped in this session: sorted after everything that was not skipped. */
  skipped: boolean;
}

export function reviewConfidence(txn: Transaction, lookups: Lookups): number {
  const link = activeLink(txn, lookups);
  if (link) return link.matchScore ?? 1;
  // A friend's payment needs no category.
  if (personOn(txn)) return 1;
  if (txn.aiCategoryConfidence !== null) return txn.aiCategoryConfidence;
  return txn.categoryId ? 1 : 0;
}

/**
 * True for a transaction that belongs in the queue. You split a purchase by
 * hand, so that one is settled; one the app shared by itself is not.
 */
export function needsReview(txn: Transaction, lookups: Lookups): boolean {
  return (
    !txn.reviewed &&
    (!txn.isSplitParent || lookups.shared.purchases.has(txn.id)) &&
    isListed(txn, lookups)
  );
}

/**
 * What to ask about a transaction: whether to share it, only at a shop where
 * you shared something lately, or whether it is a friend paying you back.
 */
export function shareAsk(
  txn: Transaction,
  /** All of them, newest first: the shops are read from it. */
  transactions: readonly Transaction[],
  lookups: Lookups,
  sharing: Sharing = NO_SHARING,
): ShareAsk | undefined {
  const { shared } = lookups;
  if (shared.people.size === 0 || txn.reviewed || whyNotShared(txn) !== null) return undefined;
  if (txn.amount > 0) {
    const payback = paybackFrom(txn, shared, sharing);
    return payback
      ? {
          kind: 'payback',
          person: payback.person,
          text: `Is this ${peopleText([payback.person], lookups)} paying you back?`,
        }
      : undefined;
  }
  if (sharing.leftAlone.includes(txn.id)) return undefined;
  // It is divided already, as soon as it can be.
  if (sharing.waiting.some((w) => w.transactionId === txn.id) || ruleFor(txn, sharing.rules))
    return undefined;
  const shops = memoOn(transactions, 'shopsShared', shared.purchases, () =>
    shopsShared(transactions, shared),
  );
  const split = shops.get(shopKey(txn.name));
  if (!split || !split.others.every((o) => shared.people.has(o.person))) return undefined;
  const names = peopleText(
    split.others.map((o) => o.person),
    lookups,
  );
  return { kind: 'share', split, text: `Shared with ${names} last time.` };
}

/** Purchases a question offers; the others are behind the transaction itself. */
const CHOICES = 3;

/** Which purchase money that came in is for, when the matcher found several or wasn't sure. */
export function moneyBackAsk(txn: Transaction, lookups: Lookups): MoneyBackAsk | undefined {
  if (txn.reviewed) return undefined;
  const likely = (lookups.moneyBack.suggestions.get(txn.id) ?? []).flatMap((m) => {
    const purchase = m.purchaseId && lookups.transactionsById.get(m.purchaseId);
    return purchase ? [purchase] : [];
  });
  if (likely.length === 0) return undefined;
  return {
    kind: 'money_back',
    text: `Which purchase is this ${formatMoney(txn.amount, txn.currency)} for?`,
    choices: [
      ...likely.slice(0, CHOICES).map((p) => ({
        key: p.id,
        label: `${p.name}, ${formatShortDate(p.date)}, ${formatMoney(-p.amount, p.currency)}`,
        answer: { purchaseId: p.id },
      })),
      { key: 'cash-back', label: "It's cash back", answer: { as: 'cash_back' as const } },
      { key: 'none', label: 'None of these', answer: { as: 'none' as const } },
    ],
  };
}

/**
 * Questions first, then the lowest confidence; ties go to the newest, then to
 * the id so the order never jumps around. Skipped items follow, in the order
 * they were skipped.
 */
export function buildReviewQueue(
  transactions: readonly Transaction[],
  lookups: Lookups,
  skippedIds: readonly string[] = [],
  sharing?: Sharing,
): ReviewItem[] {
  const skippedOrder = new Map(skippedIds.map((id, i) => [id, i]));
  const items: ReviewItem[] = [];
  for (const txn of transactions) {
    if (!needsReview(txn, lookups)) continue;
    items.push({
      ...describeTransaction(txn, lookups),
      confidence: reviewConfidence(txn, lookups),
      skipped: skippedOrder.has(txn.id),
      ask: shareAsk(txn, transactions, lookups, sharing) ?? moneyBackAsk(txn, lookups),
    });
  }
  const rank = (i: ReviewItem) => (i.ask ? -1 : i.confidence);
  return items.sort((a, b) => {
    if (a.skipped !== b.skipped) return a.skipped ? 1 : -1;
    if (a.skipped && b.skipped) {
      return (skippedOrder.get(a.txn.id) ?? 0) - (skippedOrder.get(b.txn.id) ?? 0);
    }
    return (
      rank(a) - rank(b) || b.txn.date.localeCompare(a.txn.date) || a.txn.id.localeCompare(b.txn.id)
    );
  });
}

export function reviewCount(transactions: readonly Transaction[], lookups: Lookups): number {
  let n = 0;
  for (const t of transactions) if (needsReview(t, lookups)) n += 1;
  return n;
}

/** "AI 41%" text for a row: the score, or why there is none. */
export function confidenceLabel(
  item: Pick<ReviewItem, 'txn' | 'confidence' | 'transfer' | 'neutral'>,
): string {
  if (item.transfer) return `Match ${Math.round(item.confidence * 100)}%`;
  if (item.neutral) return 'Shared costs';
  if (item.txn.aiCategoryConfidence !== null) return `AI ${Math.round(item.confidence * 100)}%`;
  return item.txn.categoryId ? 'Set by you or a rule' : 'No category';
}

/** Below this the confidence shows in the warning colour. */
export const LOW_CONFIDENCE = 0.6;

export interface ReviewGroup {
  /** The name shown on the rows, usually the merchant. */
  title: string;
  count: number;
}

/**
 * Names that come up more than once in the queue, most first (ties by name),
 * so the person can look at one merchant's transactions together and mark
 * them reviewed in one go.
 */
export function reviewGroups(queue: readonly ReviewItem[], max = 6): ReviewGroup[] {
  const counts = new Map<string, number>();
  for (const item of queue) counts.set(item.title, (counts.get(item.title) ?? 0) + 1);
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([title, count]) => ({ title, count }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, max);
}
