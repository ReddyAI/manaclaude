import type { Alert, AlertsResponse, Page } from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { nextCursorOf, pagePath } from '../../data/backend/paging';

/** GET /v1/alerts: the alerts that have not been dismissed, newest first, 100 a page. */
export async function listAlerts(cursor?: string | null): Promise<Page<Alert>> {
  const r = await api<AlertsResponse>('GET', pagePath('/v1/alerts', cursor));
  return { items: r.alerts, nextCursor: nextCursorOf(r) };
}

/**
 * POST /v1/alerts/:id/dismiss: marks one alert as dismissed. It answers
 * `{ ok: true }` for an id it does not know as well.
 */
export async function dismissAlert(id: string): Promise<void> {
  await api<{ ok: boolean }>('POST', `/v1/alerts/${encodeURIComponent(id)}/dismiss`, {});
}

/** GET /v1/alerts?dismissed=1: dismissed alerts, newest dismissal first, 100 a page. */
export async function listDismissedAlerts(cursor?: string | null): Promise<Page<Alert>> {
  const r = await api<AlertsResponse>('GET', pagePath('/v1/alerts', cursor, { dismissed: '1' }));
  return { items: r.alerts, nextCursor: nextCursorOf(r) };
}

/** POST /v1/alerts/:id/restore: brings a dismissed alert back. 404 for an unknown id. */
export async function restoreAlert(id: string): Promise<void> {
  await api<{ ok: boolean }>('POST', `/v1/alerts/${encodeURIComponent(id)}/restore`, {});
}
