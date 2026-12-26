import {
  todayLocal,
  type Account,
  type CashRequest,
  type CashResponse,
  type CashTransactionDeleteResponse,
  type CreditAnswer,
  type FinanceDataset,
  type MatchRunResponse,
  type Receipt,
  type ReceiptAttachRequest,
  type ReceiptAttachResponse,
  type ReceiptLineItem,
  type ReceiptResponse,
  type SplitLineInput,
  type SplitResponse,
  type Transaction,
  type TransactionPatchRequest,
  type TransactionResponse,
} from '@manaclaude/shared';
import { api, BackendError, errorText, isSuperseded } from '../../data/backend/client';
import {
  canSaveToBackend,
  mergeTransactions,
  persist,
  refreshDataset,
  rememberReceiptUri,
  scheduleRefresh,
} from '../../data/backend/sync';
import { getBackendConfig } from '../../data/backend/config';
import { newRetryKey, sendKeyed } from '../../data/backend/retryKey';
import { reportBackendError } from '../../data/backend/status';
import { fileForm, imageTypeOf } from '../../data/backend/upload';
import { getFinance, updateFinance } from '../../data/store';
import type { Lookups } from '../../data/selectors';
import { dismissFor } from '../alerts/alertsStore';
import { splitUndone } from '../orders/ordersStore';
import { lookAnewAt } from '../sharing/tried';
import type { BulkChange, BulkPlan } from './bulk';
import { applyAddCash, type CashEntry } from './cash';
import {
  applyCashDelete,
  cashDeleteErrorText,
  isHandEnteredCash,
  reversedText,
} from './cashDelete';
import {
  applyAttachReceipt,
  applyRemoveReceipt,
  applySaveUnmatchedReceipt,
  applySetReceiptItems,
  applySplit,
  applyUndoSplit,
} from './receiptSplit';
import { categoryTarget } from './display';
import { applyEdit } from './edit';
import {
  applyAnswer,
  applyCancelExpected,
  applyEndLinks,
  applyExpect,
  applyRelease,
} from './moneyBack';
import {
  applyConfirmTransfer,
  applyLinkTransfer,
  applyRejectSuggestion,
  applyUnlinkTransfer,
} from './transfers';

/**
 * Transaction edits (session A owns this file). Each one changes the local
 * store at once, then (session E2) sends the change to the matching /v1
 * endpoint when the backend is set up in Settings; a failed save is undone and
 * shown in the banner (data/backend/sync.ts, persist).
 *
 * The logic lives in pure functions (transfers.ts, receiptSplit.ts, cash.ts)
 * that take a dataset and return a new one; these wrappers apply them to the
 * store.
 */

let counter = 0;

/** A fresh id for something created on this device. */
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}`;
}

const nowIso = () => new Date().toISOString();

type TxnResponse = TransactionResponse;
const savedTxn = (r: TxnResponse) => mergeTransactions([r.transaction]);

export function setReviewed(transactionId: string, reviewed: boolean): void {
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => ({
    ...d,
    transactions: d.transactions.map((t) =>
      t.id === transactionId
        ? { ...t, reviewed, reviewedAt: reviewed ? now : null, updatedAt: now }
        : t,
    ),
  }));
  void persist(
    'review',
    before,
    () => api<TxnResponse>('POST', `/v1/transactions/${transactionId}/review`, { reviewed }),
    { onSaved: savedTxn },
  );
  if (reviewed) dismissFor(transactionId);
}

/** How many saves run at once when many transactions change together. */
const SAVES_AT_ONCE = 4;

export interface SaveManyResult {
  /** Changed (and saved, when a backend is set up). */
  saved: number;
  /** Not saved: put back as they were, when nothing else changed them since. */
  failed: number;
}

/**
 * Changes many transactions together. The screen shows them all changed at
 * once. With a backend each one is its own request (there is no bulk route),
 * a few at a time. A failed save puts back only that transaction, if nothing
 * else changed it since, so one failure never undoes the others. The banner
 * then says how many were not saved. `what` names the change there.
 */
async function saveMany(
  what: string,
  ids: Iterable<string>,
  change: (txn: Transaction, now: string) => Transaction,
  send: (id: string) => Promise<TxnResponse>,
): Promise<SaveManyResult> {
  const wanted = new Set(ids);
  const previous = new Map(
    getFinance()
      .transactions.filter((t) => wanted.has(t.id))
      .map((t) => [t.id, t]),
  );
  if (previous.size === 0) return { saved: 0, failed: 0 };
  const now = nowIso();
  updateFinance((d) => ({
    ...d,
    transactions: d.transactions.map((t) => (previous.has(t.id) ? change(t, now) : t)),
  }));
  if (!canSaveToBackend()) return { saved: previous.size, failed: 0 };

  const scope = getBackendConfig().scope;
  const waiting = [...previous.keys()];
  const saved: Transaction[] = [];
  const failed: string[] = [];
  let reason: unknown = null;
  let superseded = false;
  const work = async () => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      if (superseded) return;
      try {
        saved.push((await send(id)).transaction);
      } catch (e) {
        if (isSuperseded(e)) {
          superseded = true;
          return;
        }
        failed.push(id);
        reason ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SAVES_AT_ONCE, waiting.length) }, () => work()));
  // The data on screen is no longer this backend's: nothing to merge, undo or report.
  if (superseded || getBackendConfig().scope !== scope) return { saved: 0, failed: 0 };
  mergeTransactions(saved);
  if (failed.length > 0) {
    const undo = new Set(failed);
    updateFinance((d) => ({
      ...d,
      transactions: d.transactions.map((t) =>
        undo.has(t.id) && t.updatedAt === now ? (previous.get(t.id) ?? t) : t,
      ),
    }));
    const count = failed.length === 1 ? '1 transaction' : `${failed.length} transactions`;
    reportBackendError(`Not saved (${what} ${count}). ${errorText(reason)}`);
  }
  return { saved: saved.length, failed: failed.length };
}

/** "Mark all reviewed" in the review queue, and r with a selection in the table. */
export function markAllReviewed(ids: readonly string[]): Promise<SaveManyResult> {
  const left = new Set(
    getFinance()
      .transactions.filter((t) => !t.reviewed)
      .map((t) => t.id),
  );
  return saveMany(
    'review',
    ids.filter((id) => left.has(id)),
    (t, now) => ({ ...t, reviewed: true, reviewedAt: now, updatedAt: now }),
    (id) => api<TxnResponse>('POST', `/v1/transactions/${id}/review`, { reviewed: true }),
  );
}

const BULK_LABEL: Record<BulkChange['type'], string> = {
  category: 'category of',
  tags: 'tags of',
  excluded: 'edit',
  kind: 'kind of',
  reviewed: 'review',
};

/** Stores one change for many transactions, as worked out by `planBulk`. */
export async function editMany(plan: BulkPlan, change: BulkChange): Promise<SaveManyResult> {
  if (change.type === 'reviewed') return markAllReviewed([...plan.patches.keys()]);
  const result = await saveMany(
    BULK_LABEL[change.type],
    plan.patches.keys(),
    (t, now) => applyPatch(t, plan.patches.get(t.id) ?? {}, now),
    (id) => api<TxnResponse>('PATCH', `/v1/transactions/${id}`, plan.patches.get(id)),
  );
  if (change.type === 'kind') updateFinance(withoutEndedLinks);
  return result;
}

/** Entries that are no longer ordinary money in came back for no purchase. The Worker ends that too. */
function withoutEndedLinks(d: FinanceDataset): FinanceDataset {
  const tied = new Set((d.moneyBack ?? []).map((m) => m.creditId));
  const ended = d.transactions.filter(
    (t) => tied.has(t.id) && (t.amount <= 0 || t.kind !== 'regular'),
  );
  return applyEndLinks(
    d,
    ended.map((t) => t.id),
    nowIso(),
  );
}

/** An edit as it will look once saved, a picked category and "reviewed" included. */
function applyPatch(t: Transaction, patch: TransactionPatchRequest, now: string): Transaction {
  const { reviewed, ...fields } = patch;
  const next = { ...applyEdit(t, fields, now), updatedAt: now };
  if (reviewed !== undefined) {
    next.reviewed = reviewed;
    next.reviewedAt = reviewed ? now : null;
  }
  if (patch.categoryId !== undefined) {
    next.categorySource = 'user';
    next.aiCategoryConfidence = null;
  }
  return next;
}

/**
 * The person picked a category: it counts as a correction. The AI score no
 * longer applies, the field is marked as theirs so sync and AI leave it
 * alone, and the transaction counts as reviewed. Both go in one save; with
 * the category alone the Worker's answer would put it back in the queue.
 */
export function setCategory(transactionId: string, categoryId: string): void {
  const now = nowIso();
  const before = getFinance();
  const patch: TransactionPatchRequest = { categoryId, reviewed: true };
  updateFinance((d) => ({
    ...d,
    transactions: d.transactions.map((t) =>
      t.id === transactionId ? applyPatch(t, patch, now) : t,
    ),
  }));
  void persist(
    'category',
    before,
    () => api<TxnResponse>('PATCH', `/v1/transactions/${transactionId}`, patch),
    { onSaved: savedTxn },
  );
}

/** A category picked for a row of a list. On a shared purchase it goes on your own part. */
export function pickCategory(txn: Transaction, categoryId: string, lookups: Lookups): void {
  const target = categoryTarget(txn, lookups);
  if (!target) return;
  setCategory(target.id, categoryId);
  if (target.id !== txn.id && !txn.reviewed) setReviewed(txn.id, true);
}

/**
 * Saves an edit of name, date, amount, notes, kind, tags or "left out"
 * (PATCH /v1/transactions/:id). Send only the fields that changed: the Worker
 * marks each one as edited by hand, so syncs, imports, rules and the AI never
 * change it again. The screen changes at once; a refused save is undone and
 * the banner says why.
 */
export function editTransaction(transactionId: string, patch: TransactionPatchRequest): void {
  if (Object.keys(patch).length === 0) return;
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => {
    const next = {
      ...d,
      transactions: d.transactions.map((t) =>
        t.id === transactionId ? applyPatch(t, patch, now) : t,
      ),
    };
    return patch.kind === undefined && patch.amount === undefined ? next : withoutEndedLinks(next);
  });
  const txn = before.transactions.find((t) => t.id === transactionId);
  // A hand-entered cash amount moves its wallet's balance, so the accounts are read again.
  const movesCash = patch.amount !== undefined && !!txn && isHandEnteredCash(txn, before);
  void persist(
    'edit',
    before,
    () => api<TxnResponse>('PATCH', `/v1/transactions/${transactionId}`, patch),
    { onSaved: savedTxn, refreshAfter: movesCash, explain: editErrorText },
  );
}

/** The Worker's refusals of an edit in plain words; null for its own message. */
export function editErrorText(e: unknown): string | null {
  if (!(e instanceof BackendError) || e.status !== 409) return null;
  switch (e.code) {
    case 'cash_balance_unknown':
      return "This cash entry is from before your backend kept a record of what each entry did to the wallet balance. Enter the wallet's balance first (Accounts, the cash account, Edit), then change the amount again.";
    case 'cash_balance_overflow':
      return 'The new amount would make the wallet balance too large to store, so the edit was not saved.';
    case 'account_changed':
      scheduleRefresh();
      return 'The wallet or this entry changed while saving. Your data is being loaded again; look at the entry and try again.';
    default:
      return null;
  }
}

// Transfers -----------------------------------------------------------------

export function linkTransfer(aTransactionId: string, bTransactionId: string): void {
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => applyLinkTransfer(d, aTransactionId, bTransactionId, now));
  void persist(
    'link',
    before,
    () =>
      api('POST', `/v1/transactions/${aTransactionId}/link`, {
        otherTransactionId: bTransactionId,
      }),
    { refreshAfter: true },
  );
}

export function unlinkTransfer(linkId: string): void {
  const now = nowIso();
  const before = getFinance();
  const link = before.transferLinks.find((l) => l.id === linkId);
  updateFinance((d) => applyUnlinkTransfer(d, linkId, now));
  if (!link) return;
  void persist(
    'unlink',
    before,
    () => api('POST', `/v1/transactions/${link.outTransactionId}/unlink`),
    { refreshAfter: true },
  );
}

export function confirmTransfer(linkId: string): void {
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => applyConfirmTransfer(d, linkId, now));
  void persist(
    'confirm transfer',
    before,
    () => api('POST', `/v1/transfer-links/${linkId}/confirm`),
    {
      refreshAfter: true,
    },
  );
}

/**
 * Turns down one suggested pair (POST /v1/transfer-links/:id/reject). The
 * Worker keeps it as rejected so the matcher never proposes it again.
 */
export function rejectSuggestion(linkId: string): void {
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => applyRejectSuggestion(d, linkId, now));
  void persist('not a transfer', before, () => api('POST', `/v1/transfer-links/${linkId}/reject`), {
    refreshAfter: true,
  });
}

// Money that came back for a purchase ----------------------------------------

/** Says which purchase money that came in is for, or that it is cash back or for none. */
export function answerCredit(creditId: string, answer: CreditAnswer): void {
  const before = getFinance();
  updateFinance((d) => applyAnswer(d, creditId, answer, { id: newId('mb'), now: nowIso() }));
  if (getFinance() === before) return;
  const saved = persist(
    'what this money is for',
    before,
    () => api('PUT', `/v1/transactions/${creditId}/money-back`, answer),
    { refreshAfter: true },
  );
  lookAnewAt(creditId, saved);
}

/** Takes back what was said or found about it. */
export function releaseCredit(creditId: string): void {
  const before = getFinance();
  updateFinance((d) => applyRelease(d, creditId, nowIso()));
  const saved = persist(
    'unlink the purchase',
    before,
    () => api('DELETE', `/v1/transactions/${creditId}/money-back`),
    { refreshAfter: true },
  );
  lookAnewAt(creditId, saved);
}

/** Money you know will come for a purchase: a clipped offer, a promised refund. */
export function expectMoneyBack(
  purchase: Transaction,
  input: { amount: number; kind: 'offer' | 'refund' },
): void {
  const before = getFinance();
  updateFinance((d) => applyExpect(d, purchase, input, { id: newId('mb'), now: nowIso() }));
  void persist(
    'money back expected',
    before,
    () => api('POST', `/v1/transactions/${purchase.id}/money-back/expected`, input),
    { refreshAfter: true },
  );
}

/** It isn't coming after all. */
export function cancelExpected(id: string): void {
  const before = getFinance();
  updateFinance((d) => applyCancelExpected(d, id));
  void persist('money back expected', before, () => api('DELETE', `/v1/money-back/${id}`), {
    refreshAfter: true,
  });
}

/**
 * Runs the Worker's transfer matcher over every unlinked transaction (POST
 * /v1/transfer-links/run), then loads the data again so new links and
 * suggestions show. Safe to run any number of times: the Worker never links
 * a transaction twice.
 */
export async function runTransferMatching(): Promise<MatchRunResponse> {
  const result = await api<MatchRunResponse>('POST', '/v1/transfer-links/run');
  await refreshDataset();
  return result;
}

/** Uploads a receipt photo from the phone and swaps the local record for the backend's. */
function uploadReceipt(localId: string, localUri: string, transactionId?: string): void {
  const before = getFinance();
  // One key per photo: a lost answer is sent once more with the same key and bytes.
  const idempotencyKey = newRetryKey();
  void persist(
    'receipt',
    before,
    () =>
      sendKeyed(async () =>
        api<ReceiptResponse>(
          'POST',
          '/v1/receipts',
          await fileForm(localUri, 'receipt.jpg', imageTypeOf(localUri), {
            transactionId,
            idempotencyKey,
          }),
          { timeoutMs: 90_000 },
        ),
      ),
    {
      onSaved: ({ receipt }) => {
        rememberReceiptUri(receipt.id, localUri);
        updateFinance((d) => ({
          ...d,
          receipts: releaseReplaced(
            d.receipts.map((r) => (r.id === localId ? { ...receipt, localUri } : r)),
            receipt,
            nowIso(),
          ),
          transactions: d.transactions.map((t) =>
            t.receiptId === localId ? { ...t, receiptId: receipt.id } : t,
          ),
        }));
      },
      refreshAfter: true,
    },
  );
}

// Receipts ------------------------------------------------------------------

/** Attach a photo already saved on this device. Returns the new receipt's id. */
export function attachReceipt(transactionId: string, localUri: string): string {
  const id = newId('rcp');
  const now = nowIso();
  updateFinance((d) => applyAttachReceipt(d, transactionId, id, localUri, now));
  uploadReceipt(id, localUri, transactionId);
  return id;
}

/** Keep a shared photo without a transaction; the backend matches it later. */
export function saveUnmatchedReceipt(localUri: string): string {
  const id = newId('rcp');
  const now = nowIso();
  updateFinance((d) => applySaveUnmatchedReceipt(d, id, localUri, now));
  uploadReceipt(id, localUri);
  return id;
}

export function setReceiptItems(receiptId: string, items: readonly ReceiptLineItem[]): void {
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => applySetReceiptItems(d, receiptId, items, now));
  void persist('receipt items', before, () =>
    api('PATCH', `/v1/receipts/${receiptId}`, { lineItems: items }),
  );
}

export function removeReceipt(receiptId: string): void {
  const now = nowIso();
  const before = getFinance();
  updateFinance((d) => applyRemoveReceipt(d, receiptId, now));
  void persist('remove receipt', before, () => api('DELETE', `/v1/receipts/${receiptId}`));
}

// Splits --------------------------------------------------------------------

/** The backend's parts replace the ones made on the phone (their ids differ). */
function savedSplit({ parent, children }: SplitResponse): void {
  const local = getFinance()
    .transactions.filter((t) => t.splitParentId === parent.id)
    .map((t) => t.id);
  mergeTransactions(
    [parent, ...children],
    Object.fromEntries(
      local.filter((id) => !children.some((c) => c.id === id)).map((id) => [id, '']),
    ),
  );
}

const reviewOnWorker = (id: string) =>
  api<TxnResponse>('POST', `/v1/transactions/${id}/review`, { reviewed: true });

/**
 * Split a transaction. Returns an error message, or null when it worked. By
 * hand it counts as reviewed; the Worker keeps the review state through a
 * split, so that is saved first.
 */
export function splitTransaction(
  transactionId: string,
  lines: readonly SplitLineInput[],
  idempotencyKey: string = newId('split'),
  /** false when the app splits it by itself: it still waits for your check. */
  reviewed = true,
): string | null {
  const now = nowIso();
  const before = getFinance();
  const result = applySplit(before, transactionId, lines, idempotencyKey, now, reviewed);
  if (result.error) return result.error;
  const was = before.transactions.find((t) => t.id === transactionId)?.reviewed;
  updateFinance(() => result.data);
  void persist(
    'split',
    before,
    async () => {
      if (reviewed && !was) await reviewOnWorker(transactionId);
      return api<SplitResponse>('POST', `/v1/transactions/${transactionId}/split`, {
        lines,
        idempotencyKey,
      });
    },
    { onSaved: savedSplit },
  );
  return null;
}

/**
 * Splits a transaction that is split already in another way: the old parts go
 * and the new ones come, in one step on screen. Returns an error message, or
 * null.
 */
export function splitAgain(
  transactionId: string,
  lines: readonly SplitLineInput[],
  idempotencyKey: string,
): string | null {
  const now = nowIso();
  const before = getFinance();
  const result = applySplit(
    applyUndoSplit(before, transactionId, now),
    transactionId,
    lines,
    idempotencyKey,
    now,
  );
  if (result.error) return result.error;
  const was = before.transactions.find((t) => t.id === transactionId)?.reviewed;
  updateFinance(() => result.data);
  void persist(
    'split',
    before,
    async () => {
      try {
        if (!was) await reviewOnWorker(transactionId);
        await api('DELETE', `/v1/transactions/${transactionId}/split`);
        return await api<SplitResponse>('POST', `/v1/transactions/${transactionId}/split`, {
          lines,
          idempotencyKey,
        });
      } catch (e) {
        // It may have stopped half way, with the old parts gone: show what is there now.
        scheduleRefresh();
        throw e;
      }
    },
    { onSaved: savedSplit },
  );
  return null;
}

/** `then` changes the whole once it is one again, such as to the category a part had. */
export function undoSplit(transactionId: string, then: TransactionPatchRequest = {}): void {
  const now = nowIso();
  const before = getFinance();
  const patched = Object.keys(then).length > 0;
  updateFinance((d) => {
    const undone = applyUndoSplit(d, transactionId, now);
    if (!patched || undone === d) return undone;
    return {
      ...undone,
      transactions: undone.transactions.map((t) =>
        t.id === transactionId ? applyPatch(t, then, now) : t,
      ),
    };
  });
  void persist(
    'undo split',
    before,
    async () => {
      await api('DELETE', `/v1/transactions/${transactionId}/split`);
      if (patched) await api<TxnResponse>('PATCH', `/v1/transactions/${transactionId}`, then);
    },
    { refreshAfter: true, onSaved: () => splitUndone(transactionId) },
  );
}

// Cash ----------------------------------------------------------------------

/** Add a cash transaction. Returns the new transaction's id. */
/** The newest entry made by hand: its id, and the one it has once the backend saved it (null when it didn't). */
let newestCash: { id: string; saved: Promise<string | null> } | null = null;
export const newestCashEntry = () => newestCash;

export function addCashTransaction(
  entry: Omit<CashEntry, 'id' | 'now' | 'date'> & { date?: string },
): string {
  const id = newId('txn_cash');
  const now = nowIso();
  const before = getFinance();
  const date = entry.date ?? todayLocal();
  updateFinance((d) => applyAddCash(d, { ...entry, id, now, date }));
  const account = before.accounts.find((a) => a.id === entry.accountId);
  if (account) {
    // One key per entry, so a lost answer is sent once more without making a second entry.
    const body: CashRequest = {
      amount: entry.direction === 'expense' ? -entry.amount : entry.amount,
      currency: account.currency,
      categoryId: entry.categoryId,
      name: entry.name?.trim() || undefined,
      notes: entry.notes?.trim() || undefined,
      date,
      accountId: account.id,
      idempotencyKey: newRetryKey(),
    };
    const live = canSaveToBackend();
    const answer = persist(
      'cash',
      before,
      () => sendKeyed(() => api<CashResponse>('POST', '/v1/cash', body)),
      {
        onSaved: ({ transaction }) => mergeTransactions([transaction], { [id]: transaction.id }),
        // A replay answers with the entry as it is now, so the wallet balance is read again too.
        refreshAfter: true,
      },
    );
    newestCash = { id, saved: answer.then((a) => (live ? (a?.transaction.id ?? null) : id)) };
  }
  return id;
}

// Deleting a hand-entered cash entry -------------------------------------------

export type CashDeleteOutcome =
  | { kind: 'deleted'; text: string; receipts: number }
  /** Nothing was deleted; `text` says why. */
  | { kind: 'refused'; text: string }
  /** The answer was lost and the check after it failed: check again before anything else. */
  | { kind: 'unsure'; text: string };

const txnPath = (id: string) => `/v1/transactions/${encodeURIComponent(id)}`;

/** Receipts that pointed at the entry; the Worker keeps them, waiting for a transaction. */
const receiptsOf = (id: string) =>
  getFinance().receipts.filter((r) => r.matchedTransactionId === id).length;

function dropCashEntry(id: string, account: Account | null): void {
  if (canSaveToBackend()) updateFinance((d) => applyCashDelete(d, id, account, nowIso()));
  scheduleRefresh();
}

/**
 * DELETE /v1/transactions/:id. Waits for the Worker; nothing changes on screen
 * before it answers. After a lost answer the entry is read again
 * (checkCashDeleted); the delete is never sent again by itself. Null when the
 * backend changed meanwhile.
 */
export async function deleteCashEntry(id: string): Promise<CashDeleteOutcome | null> {
  const receipts = receiptsOf(id);
  try {
    const res = await api<CashTransactionDeleteResponse>('DELETE', txnPath(id));
    dropCashEntry(id, res.account);
    return {
      kind: 'deleted',
      text: `Deleted. ${reversedText(res.reversedBalanceAmount, res.account)}`,
      receipts,
    };
  } catch (e) {
    if (isSuperseded(e)) return null;
    if (e instanceof BackendError && e.status === 404) {
      dropCashEntry(id, null);
      return { kind: 'deleted', text: 'This entry is no longer on your backend.', receipts };
    }
    if (e instanceof BackendError && (e.offline || e.status >= 500))
      return checkCashDeleted(id, receipts);
    if (e instanceof BackendError && e.status === 409) {
      if (e.code === 'account_changed') scheduleRefresh();
      return { kind: 'refused', text: cashDeleteErrorText(e.code) ?? errorText(e) };
    }
    return { kind: 'refused', text: errorText(e) };
  }
}

/** After a lost answer: GET the entry. 404 means it is gone; otherwise it was not deleted. */
export async function checkCashDeleted(
  id: string,
  receipts = receiptsOf(id),
): Promise<CashDeleteOutcome | null> {
  try {
    await api<TransactionResponse>('GET', txnPath(id));
    return {
      kind: 'refused',
      text: "Your backend's answer was lost, and the entry is still there, so it was not deleted. Try again if you still want to delete it.",
    };
  } catch (e) {
    if (isSuperseded(e)) return null;
    if (e instanceof BackendError && e.status === 404) {
      dropCashEntry(id, null);
      return {
        kind: 'deleted',
        text: "Deleted. Your backend's answer was lost, so how far the cash balance moved is not known here. Pull down on Accounts to see the balance.",
        receipts,
      };
    }
    return {
      kind: 'unsure',
      text: `Your backend did not answer, so it is not known whether the entry was deleted. Check again before doing anything else. ${errorText(e)}`,
    };
  }
}

// Attaching a receipt that is already on the Worker --------------------------

export type AttachOutcome =
  | { kind: 'attached'; receipt: Receipt }
  | { kind: 'refused'; text: string }
  | { kind: 'unsure'; text: string };

/**
 * Codex's #68: attaching a receipt to a purchase that already had one replaces
 * it, and the Worker sends the old one back to "needs review" with no
 * transaction. The app does the same until the data is loaded again.
 */
export function releaseReplaced(
  receipts: readonly Receipt[],
  kept: Receipt,
  now: string,
): Receipt[] {
  return receipts.map((r) =>
    r.id !== kept.id &&
    kept.matchedTransactionId !== null &&
    r.matchedTransactionId === kept.matchedTransactionId
      ? { ...r, matchedTransactionId: null, status: 'needs_review', updatedAt: now }
      : r,
  );
}

/** The Worker's receipt replaces the app's copy; the transaction points at it. */
function putAttached(receipt: Receipt): void {
  if (!canSaveToBackend()) return;
  const now = nowIso();
  updateFinance((d) => ({
    ...d,
    receipts: releaseReplaced(d.receipts, receipt, now).map((r) =>
      r.id === receipt.id ? { ...receipt, localUri: r.localUri ?? receipt.localUri } : r,
    ),
    transactions: d.transactions.map((t) =>
      t.id === receipt.matchedTransactionId
        ? { ...t, receiptId: receipt.id, updatedAt: now }
        : t.receiptId === receipt.id
          ? { ...t, receiptId: null, updatedAt: now }
          : t,
    ),
  }));
  scheduleRefresh();
}

/**
 * POST /v1/receipts/:id/attach. Waits for the Worker. On 409 account_changed
 * (the transaction went away meanwhile) or 404 the data is loaded again and
 * nothing is attached. After a lost answer the data is loaded again first and
 * the receipt is checked; the request is never sent again by itself. Null
 * when the backend changed meanwhile.
 */
export async function attachReceiptOnWorker(
  receiptId: string,
  transactionId: string,
): Promise<AttachOutcome | null> {
  try {
    const body: ReceiptAttachRequest = { transactionId };
    const { receipt } = await api<ReceiptAttachResponse>(
      'POST',
      `/v1/receipts/${encodeURIComponent(receiptId)}/attach`,
      body,
    );
    putAttached(receipt);
    return { kind: 'attached', receipt };
  } catch (e) {
    if (isSuperseded(e)) return null;
    if (e instanceof BackendError && e.status === 409 && e.code === 'account_changed') {
      void refreshDataset();
      return {
        kind: 'refused',
        text: 'That transaction was deleted while the receipt was being attached, so nothing was attached. The list is being loaded again; pick another transaction.',
      };
    }
    if (e instanceof BackendError && e.status === 404) {
      void refreshDataset();
      return {
        kind: 'refused',
        text: 'Your backend no longer has this receipt or that transaction, so nothing was attached. The list is being loaded again.',
      };
    }
    if (e instanceof BackendError && (e.offline || e.status >= 500))
      return checkAttached(receiptId, transactionId);
    return { kind: 'refused', text: errorText(e) };
  }
}

/** After a lost answer: load the data again and see where the receipt is now. */
export async function checkAttached(
  receiptId: string,
  transactionId: string,
): Promise<AttachOutcome | null> {
  const loaded = await refreshDataset();
  if (!loaded)
    return {
      kind: 'unsure',
      text: 'Your backend did not answer, so it is not known whether the receipt was attached. Check again before doing anything else.',
    };
  const receipt = getFinance().receipts.find((r) => r.id === receiptId);
  if (receipt?.matchedTransactionId === transactionId && receipt.status === 'matched')
    return { kind: 'attached', receipt };
  return {
    kind: 'refused',
    text: "Your backend's answer was lost and the receipt was not attached. Pick the transaction again if you still want it.",
  };
}

// Uploading a receipt photo with no transaction, then its likely purchases ---

export type ReceiptUploadOutcome =
  /** The Worker stored it; `response` carries its match and candidates. */
  | { kind: 'uploaded'; response: ReceiptResponse }
  /** Nothing was stored; `text` says why. */
  | { kind: 'refused'; text: string }
  /**
   * The answer was lost. `found` is a receipt that appeared on the Worker
   * while this was sent (most likely this one), or null.
   */
  | { kind: 'unsure'; text: string; found: Receipt | null };

/** The Worker's receipt goes into the app's data; a purchase it matched points at it. */
function putUploaded(receipt: Receipt, localUri: string): void {
  const now = nowIso();
  updateFinance((d) => ({
    ...d,
    receipts: [
      ...releaseReplaced(d.receipts, receipt, now).filter((r) => r.id !== receipt.id),
      { ...receipt, localUri },
    ],
    transactions: d.transactions.map((t) =>
      t.id === receipt.matchedTransactionId
        ? { ...t, receiptId: receipt.id, updatedAt: now }
        : t.receiptId === receipt.id
          ? { ...t, receiptId: null, updatedAt: now }
          : t,
    ),
  }));
}

/**
 * POST /v1/receipts without a transaction, waiting for the Worker's answer so
 * its match and likely purchases can be shown. Sent once: after a lost answer
 * the data is loaded again to see whether a new receipt arrived, and nothing
 * is sent once more with the same retry key, which the Worker answers with the receipt the first send stored. Null when the backend changed meanwhile.
 */
export async function uploadReceiptForMatches(
  localUri: string,
): Promise<ReceiptUploadOutcome | null> {
  const before = new Set(getFinance().receipts.map((r) => r.id));
  const idempotencyKey = newRetryKey();
  const form = () => fileForm(localUri, 'receipt.jpg', imageTypeOf(localUri), { idempotencyKey });
  try {
    await form();
  } catch {
    return {
      kind: 'refused',
      text: 'The photo could not be read on this device, so nothing was sent.',
    };
  }
  try {
    // Keyed: a lost answer is sent once more and the Worker answers with the same receipt.
    const response = await sendKeyed(async () =>
      api<ReceiptResponse>('POST', '/v1/receipts', await form(), { timeoutMs: 90_000 }),
    );
    if (canSaveToBackend()) {
      rememberReceiptUri(response.receipt.id, localUri);
      putUploaded(response.receipt, localUri);
    }
    scheduleRefresh();
    return { kind: 'uploaded', response };
  } catch (e) {
    if (isSuperseded(e)) return null;
    if (e instanceof BackendError && (e.offline || e.status >= 500)) {
      const loaded = await refreshDataset();
      if (!loaded)
        return {
          kind: 'unsure',
          found: null,
          text: "Your backend's answer was lost and your data could not be loaded again, so it is not known whether the receipt was stored. The app asked once more with the same upload, which can't store it twice. Look in Receipts to attach before sharing it again.",
        };
      const fresh = getFinance().receipts.filter((r) => !before.has(r.id));
      if (fresh.length === 1)
        return {
          kind: 'unsure',
          found: fresh[0]!,
          text: 'Your backend stored the receipt, but its answer with the likely purchases was lost.',
        };
      return {
        kind: 'unsure',
        found: null,
        text: "Your backend's answer was lost and the receipt is not in your data yet. The app asked once more with the same upload, which can't store it twice. Your backend may still be reading it: if it is not in Receipts to attach in a minute, share it again.",
      };
    }
    return { kind: 'refused', text: `The receipt was not stored. ${errorText(e)}` };
  }
}
