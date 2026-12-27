import { freeSlotsLeft, getConnector } from '@manaclaude/connectors/registry';
import type { Connection, ConnectionStatus } from '@manaclaude/shared';
import type { BadgeTone } from '../../design/components/Controls';

/** How a login is doing, and what it takes of the free ones, for the Accounts screen (session A). */

export interface StatusBadge {
  label: string;
  tone: BadgeTone;
}

const CONNECTION_STATUS: Record<ConnectionStatus, StatusBadge> = {
  healthy: { label: 'Synced', tone: 'income' },
  syncing: { label: 'Syncing', tone: 'accent' },
  needs_repair: { label: 'Repair', tone: 'pending' },
  error: { label: 'Error', tone: 'danger' },
  disconnected: { label: 'Off', tone: 'neutral' },
};

export function timeAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return 'never';
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** A healthy login syncs several times a day, so its time is worth a word only once it is old. */
const FRESH_MS = 36 * 60 * 60_000;

/** "3 days ago" once the last sync is old, null while it is fresh. */
export function staleText(iso: string | null, now: number = Date.now()): string | null {
  if (iso && now - Date.parse(iso) < FRESH_MS) return null;
  return iso ? timeAgo(iso, now) : 'Never synced';
}

export function lastSyncText(iso: string | null, now?: number): string {
  return iso ? `Synced ${timeAgo(iso, now)}` : 'Never synced';
}

export function connectionHealth(connection: Pick<Connection, 'status'>): StatusBadge {
  return CONNECTION_STATUS[connection.status];
}

/**
 * What a login costs of the free ones: "7 of 10 free logins left. This one is
 * used up for good, ...". Null where they aren't counted or it is a paid service.
 */
export function freeLoginsText(
  connectorId: string,
  used: Readonly<Record<string, number>>,
): string | null {
  const c = getConnector(connectorId);
  // One that ended has nothing left to give, whatever the count says.
  if (!c?.freeSlotsTotal || c.availability === 'unavailable') return null;
  const left = freeSlotsLeft({ ...c, freeSlotsUsed: used[c.id] ?? 0 });
  const count = `${left} of ${c.freeSlotsTotal} free logins left.`;
  return c.slotsAreLifetime
    ? `${count} This one is used up for good: if it breaks, repair it instead of removing it.`
    : count;
}

/** Why a login can't work any more: its service ended. Null while it can. */
export function endedText(connectorId: string): string | null {
  const c = getConnector(connectorId);
  return c?.availability === 'unavailable' ? (c.reason ?? 'This service ended') : null;
}
