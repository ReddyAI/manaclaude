import type { ChangeKind, ChangesResponse, ChangeWho, Id } from '@manaclaude/shared';
import { api, BackendError, errorText } from '../../data/backend/client';

export interface ChangesQuery {
  before?: number;
  who?: ChangeWho;
  kinds?: readonly ChangeKind[];
  item?: Id;
  text?: string;
}

/** GET /v1/changes */
export function loadChanges({ before, who, kinds, item, text }: ChangesQuery) {
  const query = new URLSearchParams();
  if (before !== undefined) query.set('before', String(before));
  if (who) query.set('who', who);
  if (kinds?.length) query.set('kind', kinds.join(','));
  if (item) query.set('item', item);
  if (text?.trim()) query.set('q', text.trim().slice(0, 100));
  const all = query.toString();
  return api<ChangesResponse>('GET', all ? `/v1/changes?${all}` : '/v1/changes');
}

/** Why there is no list. An older Worker has no record. */
export const changesError = (e: unknown): string =>
  e instanceof BackendError && e.status === 404
    ? 'Your backend needs an update first. From then on every change is written down here.'
    : errorText(e);
