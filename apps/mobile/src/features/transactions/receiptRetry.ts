import type { Receipt, ReceiptResponse } from '@manaclaude/shared';
import { api, BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { refreshDataset } from '../../data/backend/sync';
import { getFinance, updateFinance } from '../../data/store';
import { isOnWorker } from './receiptInbox';

/** Statuses the Worker takes a retry for (Codex's #71). */
const RETRYABLE: readonly Receipt['status'][] = ['failed', 'uploaded', 'matched', 'needs_review'];

/**
 * A receipt the Worker has but could not read: no merchant, date, amounts,
 * currency, confidence or line items. Only these get a "Read again" button.
 */
export function isUnreadReceipt(r: Receipt): boolean {
  return (
    isOnWorker(r) &&
    RETRYABLE.includes(r.status) &&
    r.merchant === null &&
    r.date === null &&
    r.currency === null &&
    r.total === null &&
    r.subtotal === null &&
    r.tax === null &&
    r.tip === null &&
    r.aiConfidence === null &&
    r.lineItems.length === 0
  );
}

export type RetryOutcome =
  | { kind: 'read'; receipt: Receipt }
  | { kind: 'refused'; text: string }
  | { kind: 'unsure'; text: string };

function putReceipt(receipt: Receipt): void {
  updateFinance((d) => ({
    ...d,
    receipts: d.receipts.map((r) =>
      r.id === receipt.id ? { ...receipt, localUri: r.localUri ?? receipt.localUri } : r,
    ),
  }));
}

/** Plain words for a refused retry. */
export function retryErrorText(e: unknown): string {
  if (e instanceof BackendError) {
    if (e.status === 409 && e.code === 'receipt_scan_unavailable')
      return 'Your backend is already reading this receipt, or it has details now. The data is being loaded again. A read that seems stuck can be tried again after 5 minutes.';
    if (e.status === 409 && e.code === 'receipt_changed')
      return 'This receipt changed on your backend meanwhile. The data is being loaded again; look at it before trying again.';
    if (e.status === 409 && e.code === 'ai_disabled')
      return 'AI is switched off on your backend, so the receipt cannot be read. Turn on AI features in Settings, AI, then try again.';
    if (e.status === 503 && e.code === 'ai_unavailable')
      return 'The AI could not be reached, so the receipt was not read. Try again later.';
    if (e.status === 404)
      return 'Your backend no longer has this receipt. The data is being loaded again.';
    if (e.status === 400)
      return 'Your backend could not use this photo. Remove it and take a clearer one.';
  }
  return `The receipt was not read. ${errorText(e)}`;
}

/**
 * POST /v1/receipts/:id/retry (Codex's #71): asks the Worker to read the
 * photo again. Sent once; the data is loaded again after an answer or a lost
 * one. Null when the backend changed meanwhile.
 */
export async function retryReceiptRead(receiptId: string): Promise<RetryOutcome | null> {
  try {
    const { receipt } = await api<ReceiptResponse>(
      'POST',
      `/v1/receipts/${encodeURIComponent(receiptId)}/retry`,
      undefined,
      { timeoutMs: 90_000 },
    );
    putReceipt(receipt);
    void refreshDataset();
    return { kind: 'read', receipt };
  } catch (e) {
    if (isSuperseded(e)) return null;
    if (
      e instanceof BackendError &&
      (e.offline || e.status >= 500) &&
      e.code !== 'ai_unavailable'
    ) {
      const loaded = await refreshDataset();
      const now = getFinance().receipts.find((r) => r.id === receiptId);
      if (loaded && now && !isUnreadReceipt(now)) return { kind: 'read', receipt: now };
      return {
        kind: 'unsure',
        text: "Your backend's answer was lost. It may still be reading the receipt; look again in a minute before trying again.",
      };
    }
    if (
      e instanceof BackendError &&
      (e.status === 404 || (e.status === 409 && e.code !== 'ai_disabled'))
    )
      void refreshDataset();
    return { kind: 'refused', text: retryErrorText(e) };
  }
}

/** What a finished read found, in a line. */
export function retryDoneText(r: Receipt): string {
  if (isUnreadReceipt(r)) return 'Your backend tried again but still could not read this receipt.';
  return r.merchant ? `Read: ${r.merchant}.` : 'Read. Check the details below.';
}
