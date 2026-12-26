import {
  formatMoney,
  formatShortDate,
  personOn,
  type CreditAnswer,
  type Id,
  type ReviewQuestion,
  type ShareSplit,
  type Transaction,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import { activeLink, describeTransaction, type TransactionListRow } from './display';

/**
 * The review queue: what the app asks you about, questions first and then the
 * least certain. Which entries those are, and why, is decided in shared
 * (`policy/review.ts`); this puts the words and the buttons to it.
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
  /** One line under the row that says why it is asked. None on an entry that is only new. */
  why?: string;
  /** It is about the money, not about the category. */
  odd?: boolean;
  /** The same with a button for each answer. The check mark says no, and nothing changes. */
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

/** What the app wants to know about an entry; null for a new one without a question. */
export function questionOf(txn: Transaction, lookups: Lookups): ReviewQuestion | null {
  const state = lookups.review.of(txn);
  return state.state === 'ask' ? state.question : null;
}

export const needsReview = (txn: Transaction, lookups: Lookups): boolean =>
  lookups.review.of(txn).state === 'ask';

/** Purchases a question offers; the others are behind the transaction itself. */
const CHOICES = 3;

/** The question with its buttons. The others are answered on the transaction, or with the check mark. */
function askOf(q: ReviewQuestion, txn: Transaction, lookups: Lookups): ReviewAsk | undefined {
  if (q.reason === 'shared' && q.split) return { kind: 'share', split: q.split, text: q.text };
  if (q.reason === 'payback' && q.person)
    return { kind: 'payback', person: q.person, text: q.text };
  if (q.reason !== 'money_back' && q.reason !== 'credit') return undefined;
  const likely = (q.purchaseIds ?? []).flatMap((id) => lookups.transactionsById.get(id) ?? []);
  return {
    kind: 'money_back',
    text: q.text,
    choices: [
      ...likely.slice(0, CHOICES).map((p) => ({
        key: p.id,
        label: `${p.name}, ${formatShortDate(p.date)}, ${formatMoney(-p.amount, p.currency)}`,
        answer: { purchaseId: p.id },
      })),
      { key: 'cash-back', label: "It's cash back", answer: { as: 'cash_back' as const } },
      {
        key: 'none',
        label: likely.length > 0 ? 'None of these' : 'For no purchase',
        answer: { as: 'none' as const },
      },
    ],
  };
}

/** Questions with a button, then the other ones about the money, then the least certain categories. */
function rank(i: ReviewItem): number {
  if (i.ask) return -2;
  return i.why !== undefined && i.odd ? -1 : i.confidence;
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
): ReviewItem[] {
  const skippedOrder = new Map(skippedIds.map((id, i) => [id, i]));
  const items: ReviewItem[] = [];
  for (const txn of transactions) {
    if (!needsReview(txn, lookups)) continue;
    const question = questionOf(txn, lookups);
    items.push({
      ...describeTransaction(txn, lookups),
      confidence: reviewConfidence(txn, lookups),
      skipped: skippedOrder.has(txn.id),
      ...(question
        ? {
            why: question.text,
            odd: question.reason !== 'no_category' && question.reason !== 'doubtful',
            ask: askOf(question, txn, lookups),
          }
        : {}),
    });
  }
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
