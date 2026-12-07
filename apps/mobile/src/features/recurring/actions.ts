import type {
  Id,
  RecurringCreateRequest,
  RecurringCreateResponse,
  RecurringDeleteResponse,
  RecurringItem,
  SubscriptionDecision,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { persist } from '../../data/backend/sync';
import { getFinance, updateFinance } from '../../data/store';

/** Recurring edits (session C). Local store at once; saved through /v1/recurring (session E2). */

export function setDecision(id: Id, decision: SubscriptionDecision | null): void {
  const before = getFinance();
  updateFinance((d) => ({
    ...d,
    recurring: d.recurring.map((r) => (r.id === id ? { ...r, decision } : r)),
  }));
  void persist('subscription', before, () => api('PATCH', `/v1/recurring/${id}`, { decision }));
}

/** Mark a subscription as cancelled (or bring it back). Cancelled items leave the upcoming list. */
export function setRecurringStatus(id: Id, status: 'active' | 'paused' | 'cancelled'): void {
  const before = getFinance();
  updateFinance((d) => ({
    ...d,
    recurring: d.recurring.map((r) =>
      r.id === id ? { ...r, status, decision: status === 'cancelled' ? 'cancel' : r.decision } : r,
    ),
  }));
  void persist('subscription', before, () => api('PATCH', `/v1/recurring/${id}`, { status }));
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
