import type { ReceiptCandidatesResponse, ReceiptMatch, Transaction } from '@manaclaude/shared';
import { api } from '../../data/backend/client';

/**
 * GET /v1/receipts/:id/candidates: the Worker's own picks for a receipt, as
 * scored at upload (same amount or amount plus a tip, date within 3 days,
 * merchant name), best first. Reading changes nothing.
 */
export async function receiptCandidatesFor(id: string): Promise<ReceiptMatch[]> {
  return (
    await api<ReceiptCandidatesResponse>('GET', `/v1/receipts/${encodeURIComponent(id)}/candidates`)
  ).candidates;
}

/**
 * The phone's list with the Worker's picks first, in the Worker's order. A
 * pick the phone's list left out is added when it is in the data. With a
 * search typed, the phone's list is shown as it is.
 */
export function withWorkerPicks(
  local: readonly Transaction[],
  picks: readonly ReceiptMatch[],
  all: readonly Transaction[],
  searching: boolean,
): Transaction[] {
  if (searching || picks.length === 0) return [...local];
  const byId = new Map(all.map((t) => [t.id, t]));
  const first = picks
    .map((p) => local.find((t) => t.id === p.transactionId) ?? byId.get(p.transactionId))
    .filter((t): t is Transaction => t !== undefined);
  const firstIds = new Set(first.map((t) => t.id));
  return [...first, ...local.filter((t) => !firstIds.has(t.id))];
}
