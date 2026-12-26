import {
  expectedMoney,
  settleCredit,
  whyNoAnswer,
  whyNotBack,
  type CreditAnswer,
  type FinanceDataset,
  type Id,
  type MinorUnits,
  type MoneyBack,
  type Transaction,
} from '@manaclaude/shared';

/**
 * What you say about money that came back for a purchase, on the data on this
 * device. The Worker does the same with what is stored (services/money-back.ts).
 */

const rowsIn = (data: FinanceDataset): readonly MoneyBack[] => data.moneyBack ?? [];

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
  return {
    ...data,
    moneyBack: [
      ...rows
        .filter((m) => m.id !== row.id && !gone.includes(m.id))
        .map((m): MoneyBack =>
          refused.includes(m.id)
            ? { ...m, status: 'rejected', matchedBy: 'user', updatedAt: now }
            : m,
        ),
      row,
    ],
    transactions: data.transactions.map((t) =>
      t.id === creditId && !t.reviewed
        ? { ...t, reviewed: true, reviewedAt: now, updatedAt: now }
        : t,
    ),
  };
}

/** Takes back what was said or found about an entry, so it counts as before. */
export function applyRelease(data: FinanceDataset, creditId: Id, now: string): FinanceDataset {
  const own = rowsIn(data).filter((m) => m.creditId === creditId);
  const none = own.some((m) => m.purchaseId === null && m.status === 'rejected');
  return {
    ...data,
    moneyBack: rowsIn(data).flatMap((m): MoneyBack[] => {
      if (m.creditId !== creditId) return [m];
      if (none) return m.purchaseId === null ? [] : [m];
      return m.status === 'auto' || m.status === 'confirmed'
        ? [{ ...m, status: 'rejected', matchedBy: 'user', updatedAt: now }]
        : [m];
    }),
  };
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
