import type { Transaction } from '@manaclaude/shared';

// Invented transactions. Category ids come from the sample categories.
let seq = 0;
export function txn(p: Partial<Transaction> & Pick<Transaction, 'date' | 'amount'>): Transaction {
  seq += 1;
  return {
    id: p.id ?? `t${seq}`,
    accountId: 'acc_check',
    currency: 'USD',
    originalAmount: p.amount,
    originalCurrency: p.currency ?? 'USD',
    name: `Demo ${seq}`,
    rawName: `DEMO ${seq}`,
    merchantId: null,
    categoryId: null,
    categorySource: null,
    aiCategoryConfidence: null,
    kind: 'regular',
    pending: false,
    notes: null,
    tagIds: [],
    excluded: false,
    transferLinkId: null,
    receiptId: null,
    recurringId: null,
    splitParentId: null,
    isSplitParent: false,
    reviewed: true,
    reviewedAt: null,
    userEditedFields: [],
    source: 'manual',
    connectionId: null,
    externalId: null,
    pendingExternalId: null,
    importId: null,
    importFingerprint: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...p,
  } as Transaction;
}
