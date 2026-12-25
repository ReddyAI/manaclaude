import {
  billWithout,
  editedBill,
  forgetMatch,
  tieCharge,
  todayLocal,
  untieCharge,
  type Alike,
  type BillChange,
  type BillFields,
  type BillingNote,
  type ChargeMatch,
  type Id,
  type RecurringChangeResponse,
  type RecurringCreateRequest,
  type RecurringCreateResponse,
  type RecurringDeleteResponse,
  type RecurringItem,
  type SubscriptionDecision,
} from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';
import { mergeTransactions, persist } from '../../data/backend/sync';
import { billsOf } from '../../data/bills';
import { getSettings, updateSettings } from '../../data/settingsStore';
import { getFinance, updateFinance } from '../../data/store';

/**
 * Changes to bills, subscriptions and pay. The screen changes at once, by the
 * same rules the Worker goes by (shared, planning/bills.ts), and the change is
 * then sent; a refused one is undone and the banner says why.
 */

const pathOf = (id: Id) => `/v1/recurring/${encodeURIComponent(id)}`;

/** A backend from before bills could be changed knows neither the fields nor the pages for it. */
export function billErrorText(e: unknown): string | null {
  if (!(e instanceof BackendError)) return null;
  const older =
    (e.status === 400 && /unrecognized key/i.test(e.message)) ||
    (e.status === 404 && e.message === 'Not found.');
  return older ? "Your backend is older than this app and can't keep this yet." : null;
}

/** Only the answer to the last change of a bill counts: an earlier one knows less. */
const sent = new Map<Id, number>();

function show(change: RecurringChangeResponse): void {
  const changed = [change.recurring, ...(change.left ? [change.left] : [])];
  updateFinance((d) => ({
    ...d,
    recurring: d.recurring.map((r) => changed.find((c) => c.id === r.id) ?? r),
  }));
  mergeTransactions(change.transactions ?? []);
}

/** Works out a change of one bill, shows it and sends it. */
function change(
  id: Id,
  work: (item: RecurringItem, bills: ReturnType<typeof billsOf>) => BillChange | null,
  send: () => Promise<RecurringChangeResponse>,
): void {
  const before = getFinance();
  const bills = billsOf(before);
  const item = bills.items.find((r) => r.id === id);
  const result = item ? work(item, bills) : null;
  if (!result) return;
  show(result);
  const turn = (sent.get(id) ?? 0) + 1;
  sent.set(id, turn);
  void persist('bill', before, send, {
    onSaved: (answer) => {
      if (sent.get(id) === turn) show(answer);
    },
    explain: billErrorText,
  });
}

export function editRecurring(id: Id, fields: BillFields): void {
  if (Object.keys(fields).length === 0) return;
  change(
    id,
    (item, { charges }) => ({
      recurring: editedBill(item, fields, charges.get(id) ?? [], todayLocal()),
      transactions: [],
    }),
    () => api('PATCH', pathOf(id), fields),
  );
}

export const setDecision = (id: Id, decision: SubscriptionDecision | null): void =>
  editRecurring(id, { decision });

/** Mark a subscription as cancelled (or bring it back). Cancelled items leave the upcoming list. */
export const setRecurringStatus = (id: Id, status: RecurringItem['status']): void =>
  editRecurring(id, { status });

/** Ties a transaction to a bill, and with `alike` the others like it that have none. */
export function tieToBill(id: Id, transactionId: Id, alike: Alike): void {
  const now = new Date().toISOString();
  change(
    id,
    (item, { items, charges }) => {
      const all = getFinance().transactions;
      const txn = all.find((t) => t.id === transactionId);
      if (!txn) return null;
      const others = all.filter((t) => t.recurringId === null || t.recurringId === id);
      const result = tieCharge(item, txn, alike, others, now);
      const from = items.find((r) => r.id === txn.recurringId && r.id !== id);
      if (from) result.left = billWithout(from, txn.id, charges.get(from.id) ?? []);
      return result;
    },
    () => api('POST', `${pathOf(id)}/charges`, { transactionId, alike }),
  );
}

/** Takes a transaction off a bill, and keeps the nightly run from tying it again. */
export function untieFromBill(id: Id, transactionId: Id): void {
  const now = new Date().toISOString();
  change(
    id,
    (item, { charges }) => {
      const txn = getFinance().transactions.find((t) => t.id === transactionId);
      return txn ? untieCharge(item, txn, charges.get(id) ?? [], now) : null;
    },
    () => api('DELETE', `${pathOf(id)}/charges/${encodeURIComponent(transactionId)}`),
  );
}

/** Stops looking for charges of a name, and takes off those that came by it. */
export function forgetName(id: Id, match: ChargeMatch): void {
  const now = new Date().toISOString();
  const same = (m: ChargeMatch) => m.name === match.name && m.about === match.about;
  const left = (billsOf(getFinance()).items.find((r) => r.id === id)?.matches ?? []).filter(
    (m) => !same(m),
  );
  change(
    id,
    (item, { charges }) => forgetMatch(item, match, charges.get(id) ?? [], now),
    () => api('PATCH', pathOf(id), { matches: left }),
  );
}

/** Who bills it, where to cancel it, when a trial ends. Kept with your settings. */
export function noteBilling(id: Id, note: BillingNote): void {
  const { [id]: _, ...rest } = getSettings().billingNotes ?? {};
  updateSettings({ billingNotes: Object.keys(note).length === 0 ? rest : { ...rest, [id]: note } });
}

/** POST /v1/recurring: one added by hand, under an id made on this phone. */
export function createRecurring(body: RecurringCreateRequest): Promise<RecurringCreateResponse> {
  return api<RecurringCreateResponse>('POST', '/v1/recurring', body);
}

/** DELETE /v1/recurring/:id */
export function deleteRecurring(id: Id): Promise<RecurringDeleteResponse> {
  return api<RecurringDeleteResponse>('DELETE', `/v1/recurring/${encodeURIComponent(id)}`);
}

export function putRecurringInData(item: RecurringItem): void {
  updateFinance((d) => ({
    ...d,
    recurring: d.recurring.some((r) => r.id === item.id)
      ? d.recurring.map((r) => (r.id === item.id ? item : r))
      : [...d.recurring, item],
  }));
}

export function dropRecurringFromData(id: Id): void {
  updateFinance((d) => ({
    ...d,
    recurring: d.recurring.filter((r) => r.id !== id),
    transactions: d.transactions.map((t) =>
      t.recurringId === id ? { ...t, recurringId: null } : t,
    ),
  }));
}
