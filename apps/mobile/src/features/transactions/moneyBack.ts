import {
  ACTIVE_MONEY_BACK_STATUSES,
  dividedLike,
  expectedMoney,
  settleCredit,
  sharedCosts,
  stillExpected,
  unlinkMoneyBack,
  whyNoAnswer,
  whyNotBack,
  type CreditAnswer,
  type FinanceDataset,
  type Id,
  type MinorUnits,
  type MoneyBack,
  type Transaction,
  type TransactionPatchRequest,
} from '@manaclaude/shared';
import { applyEdit } from './edit';
import { applyUndoSplit } from './receiptSplit';

/**
 * What you say about money that came back for a purchase, on the data on this
 * device. The Worker does the same with what is stored (services/money-back.ts).
 */

const rowsIn = (data: FinanceDataset): readonly MoneyBack[] => data.moneyBack ?? [];
const isLinked = (m: MoneyBack) => ACTIVE_MONEY_BACK_STATUSES.includes(m.status);

/**
 * A refund that isn't for this purchase after all is no longer divided like it.
 * What you set on your own part stays.
 */
function wholeAgain(
  data: FinanceDataset,
  refundId: Id,
  purchaseId: Id | null,
  now: string,
): FinanceDataset {
  if (purchaseId === null) return data;
  const { purchases } = sharedCosts(data.transactions, data.tags);
  const refund = purchases.get(refundId);
  if (!refund || !dividedLike(refund, purchases.get(purchaseId))) return data;
  const [own] = refund.mine;
  const { whole } = refund;
  const keep: TransactionPatchRequest = {
    ...(own && own.categoryId !== whole.categoryId ? { categoryId: own.categoryId } : {}),
    ...(own && own.tagIds.join() !== whole.tagIds.join() ? { tagIds: own.tagIds } : {}),
  };
  const undone = applyUndoSplit(data, refundId, now);
  return {
    ...undone,
    transactions: undone.transactions.map((t) =>
      t.id !== refundId
        ? t
        : {
            ...applyEdit(t, keep, now),
            ...('categoryId' in keep
              ? { categorySource: 'user' as const, aiCategoryConfidence: null }
              : {}),
          },
    ),
  };
}

/** The purchase an entry is tied to now, if any. */
const linkedPurchase = (data: FinanceDataset, creditId: Id): Id | null =>
  rowsIn(data).find((m) => m.creditId === creditId && isLinked(m))?.purchaseId ?? null;

/** Says what money that came in is for. Returns the data unchanged when that can't be. */
export function applyAnswer(
  data: FinanceDataset,
  creditId: Id,
  answer: CreditAnswer,
  stamp: { id: Id; now: string },
): FinanceDataset {
  const credit = data.transactions.find((t) => t.id === creditId);
  if (!credit || whyNoAnswer(credit) !== null) return data;
  const rows = rowsIn(data);
  const purchaseId = 'purchaseId' in answer ? answer.purchaseId : null;
  if (purchaseId !== null) {
    const purchase = data.transactions.find((t) => t.id === purchaseId);
    const others = rows.filter((m) => m.purchaseId === purchaseId && m.creditId !== creditId);
    if (!purchase || whyNotBack(purchase, credit.amount, credit.currency, others) !== null)
      return data;
  }
  const { row, gone, refused } = settleCredit(credit, answer, rows, stamp);
  const { now } = stamp;
  const was = linkedPurchase(data, creditId);
  const next = was === purchaseId ? data : wholeAgain(data, creditId, was, now);
  const stored = new Set([row, ...refused].map((m) => m.id));
  return {
    ...next,
    moneyBack: [...rows.filter((m) => !stored.has(m.id) && !gone.includes(m.id)), ...refused, row],
    transactions: next.transactions.map((t) =>
      t.id === creditId && !t.reviewed
        ? { ...t, reviewed: true, reviewedAt: now, updatedAt: now }
        : t,
    ),
  };
}

/**
 * Takes back what was said or found about an entry, so it counts as before.
 * What you had said would come for the purchase is expected again.
 */
export function applyRelease(data: FinanceDataset, creditId: Id, now: string): FinanceDataset {
  const own = rowsIn(data).filter((m) => m.creditId === creditId);
  const none = own.some((m) => m.purchaseId === null && m.status === 'rejected');
  return {
    ...(none ? data : wholeAgain(data, creditId, linkedPurchase(data, creditId), now)),
    moneyBack: rowsIn(data).flatMap((m): MoneyBack[] => {
      if (m.creditId !== creditId) return [m];
      if (none) return m.purchaseId === null ? [] : [m];
      return isLinked(m) ? unlinkMoneyBack(m, now) : [m];
    }),
  };
}

/**
 * Entries that are a transfer now, or no money in at all, came back for no
 * purchase. What you had said would come for it is expected again.
 */
export function applyEndLinks(
  data: FinanceDataset,
  creditIds: readonly Id[],
  now: string,
): FinanceDataset {
  const rows = rowsIn(data);
  const isTheirs = (m: MoneyBack) =>
    m.creditId !== null && m.status !== 'rejected' && creditIds.includes(m.creditId);
  if (!rows.some(isTheirs)) return data;
  return { ...data, moneyBack: rows.flatMap((m) => (isTheirs(m) ? stillExpected(m, now) : [m])) };
}

export const applyExpect = (
  data: FinanceDataset,
  purchase: Transaction,
  input: { amount: MinorUnits; kind: 'offer' | 'refund' },
  stamp: { id: Id; now: string },
): FinanceDataset => ({
  ...data,
  moneyBack: [...rowsIn(data), expectedMoney(purchase, input, stamp)],
});

export const applyCancelExpected = (data: FinanceDataset, id: Id): FinanceDataset => ({
  ...data,
  moneyBack: rowsIn(data).filter((m) => m.id !== id),
});
