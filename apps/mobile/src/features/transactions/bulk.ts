import type { Id, Transaction, TransactionKind, TransactionPatchRequest } from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import { activeLink, ownPart } from './display';

/**
 * One change made to many transactions at once: the table's selection and the
 * phone's. This works out what each transaction needs; `saveMany` in
 * actions.ts stores it.
 */
export type BulkChange =
  | { type: 'category'; categoryId: Id }
  | { type: 'tags'; add: readonly Id[]; remove: readonly Id[] }
  | { type: 'excluded'; excluded: boolean }
  | { type: 'kind'; kind: TransactionKind }
  | { type: 'reviewed' };

export interface BulkPlan {
  /** What to send for each transaction that changes. */
  patches: Map<Id, TransactionPatchRequest>;
  /** A split's whole or a linked transfer, which this change does not fit. */
  skipped: number;
}

/** Null when the change does not fit this transaction, {} when it already says so. */
export function bulkPatch(
  txn: Transaction,
  change: BulkChange,
  lookups: Lookups,
): TransactionPatchRequest | null {
  if (change.type === 'reviewed') return txn.reviewed ? {} : { reviewed: true };
  // The parts of a split carry these, and the Worker refuses them on the whole.
  if (txn.isSplitParent) return null;
  switch (change.type) {
    case 'category':
      if (activeLink(txn, lookups)) return null;
      if (txn.categoryId === change.categoryId && txn.categorySource === 'user') return {};
      return { categoryId: change.categoryId, reviewed: true };
    case 'tags': {
      const kept = txn.tagIds.filter((id) => !change.remove.includes(id));
      const tagIds = [...kept, ...change.add.filter((id) => !kept.includes(id))];
      const same =
        tagIds.length === txn.tagIds.length && tagIds.every((id) => txn.tagIds.includes(id));
      return same ? {} : { tagIds };
    }
    case 'excluded':
      return txn.excluded === change.excluded ? {} : { excluded: change.excluded };
    case 'kind':
      // A link already says what the pair is.
      if (txn.transferLinkId) return null;
      return txn.kind === change.kind ? {} : { kind: change.kind };
  }
}

export function planBulk(
  txns: readonly Transaction[],
  change: BulkChange,
  lookups: Lookups,
): BulkPlan {
  const patches: BulkPlan['patches'] = new Map();
  let skipped = 0;
  for (const t of txns) {
    // On a purchase shared with others a change goes on your own part.
    const part = change.type === 'reviewed' || change.type === 'kind' ? null : ownPart(t, lookups);
    const patch = bulkPatch(part ?? t, change, lookups);
    if (patch === null) skipped += 1;
    else if (Object.keys(patch).length > 0) {
      patches.set((part ?? t).id, patch);
      // The list and the queue go by the purchase itself.
      if (part && patch.reviewed && !t.reviewed) patches.set(t.id, { reviewed: true });
    }
  }
  return { patches, skipped };
}

/** How many of the chosen transactions carry each tag. */
export function tagCounts(txns: readonly Transaction[]): Map<Id, number> {
  const counts = new Map<Id, number>();
  for (const t of txns) for (const id of t.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

/** What was left alone, for the line under the selection; null when nothing was. */
export function skippedText(skipped: number, change: BulkChange['type']): string | null {
  if (skipped === 0) return null;
  const which = change === 'category' || change === 'kind' ? 'linked transfer or split' : 'split';
  return skipped === 1
    ? `1 ${which} stayed as it was.`
    : `${skipped} ${change === 'category' || change === 'kind' ? 'linked transfers or splits' : 'splits'} stayed as they were.`;
}
