import {
  ConnectorRepairNeededError,
  type Connection,
  type ConnectionStatus,
  type ConnectorContext,
  type FetchLike,
} from '@manaclaude/shared';
import {
  getAdapter,
  getConnector,
  ConnectorConfigError,
  runConnectionSync as runAdapterSync,
  shouldRefreshValuation,
  supportsBankHistory,
} from '@manaclaude/connectors';
import { actingAs, actorOf, NOT_NEW } from '../changes/record';
import type { Env } from '../env';
import { fromRow, selectAll } from '../db/table';
import { connectionsTable } from '../db/tables';
import { noteProblem } from '../problems/own';
import { badRequest, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { meterDb, QueryBudget, type MeteredDb } from '../db/meter';
import { applySyncResult, markConnectionError, type SyncSummary } from './apply';
import { investmentRevision } from './investments';
import { loadCredentials, saveCredentials } from './credentials';
import { VALUATION_CONNECTORS, workerSecretsFor } from './secrets';
import { SOCKET_CONNECTORS, workerSocketConnector } from './socket';
import { connectorEnabled, PLAID_DISABLED_MESSAGE } from './policy';
import { FIRST_RETRY_DELAY_MS, retrySchedule } from './retries';

export type SyncOutcomeKind = 'ok' | 'needs_repair' | 'error' | 'skipped';

export interface ConnectionSyncReport {
  connectionId: string;
  connectorId: string;
  outcome: SyncOutcomeKind;
  /** A long first sync wrote part of its rows; call sync again (the app does, and so does the cron). */
  more: boolean;
  /** Why nothing was fetched. Disabled connectors cannot be forced. */
  skippedBecause?: 'disabled' | 'needs_repair' | 'valuation_recent' | 'account_mapping';
  status: ConnectionStatus;
  /** Short message for the UI; never a provider payload. */
  error: string | null;
  summary: SyncSummary | null;
}

export interface SyncOptions {
  /** Replaces the global fetch for every provider call (tests). */
  fetch?: typeof fetch;
  now?: () => Date;
  /** Sync a connection that needs repair, or refresh a property value early. */
  force?: boolean;
  /**
   * D1 queries this sync may spend (Workers Free plan: about 50 per invocation).
   * Default SYNC_QUERY_BUDGET. Pass a shared meter to split one invocation's
   * allowance between several syncs.
   */
  maxQueries?: number;
  meter?: MeteredDb;
  /** Most new rows written per call (default MAX_ROWS_PER_SYNC in apply.ts). */
  maxRows?: number;
  /** Replaces the Worker's outbound WebSocket (tests). */
  connectSocket?: ConnectorContext['connectSocket'];
}

/** What one sync may spend of the ~50 D1 queries a Free-plan invocation allows, leaving room for the request around it. */
export const SYNC_QUERY_BUDGET = 44;
/** A sync is not started unless at least this many queries are left (reads, writes and the after-sync steps). */
export const MIN_QUERIES_TO_START = 20;

/**
 * The fetch every provider call goes through. The connector gate also applies to injected fetches.
 * (Teller's mTLS binding used to be chosen here; Teller shut down its API in July 2026.)
 */
export function fetchForConnector(env: Env, connectorId: string, injected?: typeof fetch) {
  if (!connectorEnabled(env, connectorId)) {
    return (async () => {
      throw new ConnectorConfigError(PLAID_DISABLED_MESSAGE);
    }) as typeof fetch;
  }
  if (injected) return injected;
  // Not `return fetch`: workerd throws "Illegal invocation" when the global fetch is called as a method.
  return ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)) as typeof fetch;
}

/** Where a sync stops being worth a provider call. null = go ahead. */
export function skipReason(
  connection: Connection,
  now: Date,
  force: boolean,
): 'needs_repair' | 'valuation_recent' | null {
  if (force) return null;
  if (connection.status === 'needs_repair') return 'needs_repair';
  if (
    VALUATION_CONNECTORS.includes(connection.connectorId) &&
    !shouldRefreshValuation(connection.lastSuccessfulSyncAt, now)
  ) {
    return 'valuation_recent';
  }
  return null;
}

/**
 * Syncs one connection: reads its saved credentials, runs the adapter through
 * session D's runConnectionSync (which never throws and marks an expired login
 * needs_repair), saves any rotated credentials straight away (before anything
 * else can fail), then applies the plans to D1. Never throws for provider
 * trouble; the report says what happened. Throws only for an unknown id.
 */
export function syncConnection(
  env: Env,
  connectionId: string,
  opts: SyncOptions = {},
): Promise<ConnectionSyncReport> {
  // Whoever started it, what it changes comes from the bank.
  return actingAs(
    env.DB,
    {
      who: 'sync',
      name: null,
      device: null,
      detail: null,
      request: crypto.randomUUID(),
      skip: NOT_NEW,
    },
    () => syncOne(env, connectionId, opts),
  );
}

async function syncOne(
  env: Env,
  connectionId: string,
  opts: SyncOptions,
): Promise<ConnectionSyncReport> {
  const meter = opts.meter ?? meterDb(env.DB);
  const budget = new QueryBudget(meter, opts.maxQueries ?? SYNC_QUERY_BUDGET);
  env = { ...env, DB: meter.db };
  const row = await env.DB.prepare('SELECT * FROM connections WHERE id = ?')
    .bind(connectionId)
    .first<Record<string, unknown>>();
  if (!row) throw notFound('Connection not found.');
  const connection = fromRow(connectionsTable, row);
  const actor = actorOf(env.DB);
  if (actor) actor.name = connection.institutionName;
  const base = { connectionId, connectorId: connection.connectorId };
  // Stop before reading credentials or touching the connection's state.
  if (!connectorEnabled(env, connection.connectorId)) {
    return {
      ...base,
      outcome: 'skipped',
      more: false,
      skippedBecause: 'disabled',
      status: connection.status,
      error: PLAID_DISABLED_MESSAGE,
      summary: null,
    };
  }
  if (row.account_review) {
    return {
      ...base,
      outcome: 'skipped',
      more: false,
      skippedBecause: 'account_mapping',
      status: connection.status,
      error: null,
      summary: null,
    };
  }
  const accountMappingResult = supportsBankHistory(connection.connectorId)
    ? (row.account_review_result as string | null)
    : undefined;
  const adapter = getAdapter(connection.connectorId);
  if (!adapter) throw badRequest(`No adapter for ${connection.connectorId} yet.`, 'no_adapter');
  const nowFn = opts.now ?? (() => new Date());

  const skipped = skipReason(connection, nowFn(), opts.force ?? false);
  if (skipped) {
    return {
      ...base,
      outcome: 'skipped',
      more: false,
      skippedBecause: skipped,
      status: connection.status,
      error: connection.lastError,
      summary: null,
    };
  }

  const now = nowIso(nowFn());
  let investmentBaseline: string | undefined;
  const markError = async (
    status: ConnectionStatus,
    message: string,
    retryAfter: number | null = null,
  ) => {
    // An obsolete failure or a lost successful response cannot replace a newer
    // successful connection/cursor. Guard again inside markConnectionError's batch.
    await markConnectionError(
      env.DB,
      connection,
      status,
      message,
      now,
      retryAfter,
      investmentBaseline,
      accountMappingResult,
    );
  };
  try {
    investmentBaseline = getConnector(connection.connectorId)?.dataTypes.includes('holdings')
      ? await investmentRevision(env.DB)
      : undefined;
    const credentials = await loadCredentials(env, connection.id);
    const ctx: ConnectorContext = {
      // The app's own keys win over a same-named per-login value.
      secrets: { ...credentials, ...workerSecretsFor(env, connection.connectorId) },
      fetch: fetchForConnector(env, connection.connectorId, opts.fetch) as unknown as FetchLike,
      now: nowFn,
    };
    const socketProvider = SOCKET_CONNECTORS[connection.connectorId];
    if (socketProvider)
      ctx.connectSocket = opts.connectSocket ?? workerSocketConnector(socketProvider);
    const outcome = await runAdapterSync(adapter, ctx, connection, { force: opts.force });
    const updated = outcome.result?.updatedSecrets;
    if (updated && Object.keys(updated).length > 0) {
      // A rotated token is the only copy; store it before any later step can fail.
      await saveCredentials(env, connection.id, updated);
    }
    if (!outcome.result) {
      const failed = outcome.connection;
      await markError(failed.status, failed.lastError ?? 'Sync failed.', outcome.retryAfterSeconds);
      return {
        ...base,
        outcome: outcome.kind,
        more: false,
        status: failed.status,
        error: failed.lastError,
        summary: null,
      };
    }
    const summary = await applySyncResult(env.DB, connection, outcome.result, now, {
      budget,
      maxRows: opts.maxRows,
      investmentRevision: investmentBaseline,
      accountMappingResult,
    });
    return {
      ...base,
      outcome: 'ok',
      more: summary.more,
      status: summary.more ? 'syncing' : 'healthy',
      error: null,
      summary,
    };
  } catch (e) {
    const repair = e instanceof ConnectorRepairNeededError;
    const status: ConnectionStatus = repair ? 'needs_repair' : 'error';
    const message = e instanceof Error ? e.message : 'Sync failed.';
    await markError(status, message);
    return {
      ...base,
      outcome: repair ? 'needs_repair' : 'error',
      more: false,
      status,
      error: message.slice(0, 200),
      summary: null,
    };
  }
}

/**
 * Syncs every healthy, errored or unfinished ("syncing") connection, one after
 * another, sharing one invocation's D1 allowance: it stops starting new syncs
 * when fewer than MIN_QUERIES_TO_START queries are left, and the five-minute
 * cron picks up the rest. A connection that needs repair is skipped (a dead
 * token is not called again), and so is a disconnected one. A connection in
 * error is tried again, since most errors (rate limits, an outage) pass. One
 * failure never stops the rest.
 */
export async function syncAllConnections(
  env: Env,
  opts: SyncOptions & { only?: (c: Connection) => boolean; totalQueries?: number } = {},
): Promise<ConnectionSyncReport[]> {
  const meter = opts.meter ?? meterDb(env.DB);
  const total = opts.totalQueries ?? SYNC_QUERY_BUDGET;
  const connections = await selectAll(
    meter.db,
    connectionsTable,
    "status IN ('syncing', 'healthy', 'error') AND account_review IS NULL",
    [],
    "CASE status WHEN 'syncing' THEN 0 ELSE 1 END, created_at",
  );
  const reports: ConnectionSyncReport[] = [];
  for (const c of connections) {
    if (opts.only && !opts.only(c)) continue;
    if (total - meter.used() < MIN_QUERIES_TO_START) break;
    try {
      reports.push(await syncConnection(env, c.id, { ...opts, meter, maxQueries: total }));
    } catch (e) {
      await noteProblem(e, `the sync of ${c.connectorId}`);
    }
  }
  return reports;
}

/** Most recent occurrence of a daily UTC sync time (normally 06:30 UTC). */
export function lastDailyBoundary(now: Date, hour = 6, minute = 30): Date {
  const b = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute),
  );
  if (b.getTime() > now.getTime()) b.setUTCDate(b.getUTCDate() - 1);
  return b;
}

/**
 * The five-minute cron. First it continues long first syncs (status
 * "syncing"), then it syncs connections not synced since the last 06:30 UTC
 * boundary (plus a later boundary for Kite), and failed attempts whose
 * persistent backoff has elapsed. The shared D1 allowance limits each tick.
 */
export async function syncDueConnections(
  env: Env,
  opts: SyncOptions = {},
): Promise<ConnectionSyncReport[]> {
  const now = (opts.now ?? (() => new Date()))();
  const boundary = lastDailyBoundary(now).toISOString();
  // 16:30 IST, after the regular equity and post-close sessions. Kite only
  // serves the day's fills, so a noon success still needs an afternoon pass.
  const kiteClose = lastDailyBoundary(now, 11, 0).toISOString();
  const kiteBoundary = kiteClose > boundary ? kiteClose : boundary;
  const meter = opts.meter ?? meterDb(env.DB);
  const retries = await retrySchedule(meter.db);
  return syncAllConnections(env, {
    ...opts,
    meter,
    only: (c) => {
      if (!connectorEnabled(env, c.connectorId)) return false;
      // A successful partial write or explicit Repair queues immediate continuation.
      if (c.status === 'syncing' && !c.lastError) return true;
      const retryAt = retries.get(c.id);
      if (retryAt !== undefined) return retryAt <= now.getTime();
      // Recover failures recorded before the retry migration, including healthy-but-rate-limited logins.
      if (c.status === 'error' || c.lastError) {
        return (
          c.lastSyncAt === null || Date.parse(c.lastSyncAt) + FIRST_RETRY_DELAY_MS <= now.getTime()
        );
      }
      if (c.connectorId === 'zerodha_kite') {
        return c.lastSuccessfulSyncAt === null || c.lastSuccessfulSyncAt < kiteBoundary;
      }
      return c.lastSyncAt === null || c.lastSyncAt < boundary;
    },
  });
}
