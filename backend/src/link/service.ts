import {
  canAddFreeConnection,
  getAdapter,
  getConnector,
  slotStatus,
  LINK_ORDER,
} from '@manaclaude/connectors';
import type {
  Connection,
  ConnectorContext,
  FetchLike,
  KeyConnectorId,
  LinkConnectorOption,
  LinkOptionsResponse,
} from '@manaclaude/shared';
import type { Env } from '../env';
import { insertStatement, selectOne } from '../db/table';
import { connectionsTable } from '../db/tables';
import { prepareCredentials, saveCredentials, type Credentials } from '../sync/credentials';
import { KEY_LINKS } from './keys';
import { fetchForConnector } from '../sync/run';
import { connectorEnabled } from '../sync/policy';
import { WORKER_SECRETS_BY_CONNECTOR, workerSecretsFor } from '../sync/secrets';
import { ApiError, badRequest, conflict, notFound } from '../util/errors';
import { newId, nowIso } from '../util/ids';

/** Connectors the app can link in this version, in the order the Add account screen offers them. */
export const LINKABLE = [
  'sophtron',
  'simplefin',
  'plaid',
  'snaptrade',
  'zerodha_kite',
  'coinbase',
  'wazirx',
  'kraken',
  'binance',
  'coinstats',
  'onchain',
  'wise',
  'ibkr_flex',
  'lunch_flow',
  'trading212',
  'questrade',
  'indexa',
  'coinspot',
  'akahu',
  'up',
  'redbark',
  'monobank',
  'fio',
  'enable_banking',
  'trade_republic',
  'rentcast',
  'realie',
] as const;
export type LinkableConnector = (typeof LINKABLE)[number];

/**
 * Direct links to one provider's own accounts, or to one country's banks,
 * offered after the aggregators. They stay out of LINK_ORDER, which picks the
 * connector for a new bank or brokerage login: Wise only reaches Wise, IBKR
 * only IBKR, Akahu only New Zealand banks.
 */
const DIRECT = {
  bank: ['wise', 'enable_banking', 'akahu', 'up', 'redbark', 'monobank', 'fio'],
  brokerage: ['ibkr_flex', 'trading212', 'questrade', 'indexa', 'trade_republic'],
} as const;

/** Property value providers, in the order POST /v1/link/property picks one. */
export const PROPERTY_ORDER = ['rentcast', 'realie'] as const;

/**
 * Worker secrets the deploy workflow does not copy from GitHub secrets yet.
 * They are set once on the Worker itself: `npx wrangler secret put NAME` in backend/.
 */
const SET_ON_WORKER = new Set([
  'ENABLEBANKING_APPLICATION_ID',
  'ENABLEBANKING_PRIVATE_KEY',
  'RENTCAST_API_KEY',
  'REALIE_API_KEY',
]);

/** Which secrets to add, and where, in plain words. */
export function missingSecretsText(connectorId: string): string {
  const names = (WORKER_SECRETS_BY_CONNECTOR[connectorId] ?? []).filter((n) => n !== 'PLAID_ENV');
  return names.every((n) => SET_ON_WORKER.has(n))
    ? `add ${names.join(' and ')} as Worker ${names.length === 1 ? 'secret' : 'secrets'} (in backend/, run npx wrangler secret put ${names[0]})`
    : `add ${names.join(' and ')} as GitHub secrets and run the deploy again`;
}

/** The Android package name registered with Plaid (app.json). */
export const ANDROID_PACKAGE = 'com.reddyai.manaclaude';
/** A fixed, non-personal id for the one person who uses the app. */
export const OWNER_CLIENT_ID = 'billionaire-owner';

export function plaidEnabled(env: Env): boolean {
  return connectorEnabled(env, 'plaid');
}

/** Is every app-level secret this connector needs set? Answers yes or no, never a value. */
export function isConfigured(env: Env, connectorId: string): boolean {
  const needed = (WORKER_SECRETS_BY_CONNECTOR[connectorId] ?? []).filter((n) => n !== 'PLAID_ENV');
  const have = workerSecretsFor(env, connectorId);
  return needed.every((n) => n in have);
}

export function requireCredentialsSecret(env: Env): void {
  if (!env.CREDENTIALS_SECRET)
    throw new ApiError(
      503,
      'not_configured',
      'CREDENTIALS_SECRET is not set, so logins cannot be saved. Add it as a GitHub secret and run the deploy again.',
    );
}

export function requireConfigured(env: Env, connectorId: string): void {
  requireCredentialsSecret(env);
  if (!isConfigured(env, connectorId)) {
    throw new ApiError(
      503,
      'not_configured',
      `${getConnector(connectorId)?.name ?? connectorId} is not set up yet: ${missingSecretsText(connectorId)}.`,
    );
  }
}

export async function slotLedger(db: D1Database): Promise<Record<string, number>> {
  const res = await db
    .prepare('SELECT connector_id, used FROM connector_slots')
    .all<{ connector_id: string; used: number }>();
  return Object.fromEntries(res.results.map((r) => [r.connector_id, r.used]));
}

/** Refuses a new login when the connector is unavailable or out of free slots. */
export async function assertCanLink(db: D1Database, connectorId: string, count = 1): Promise<void> {
  const def = getConnector(connectorId);
  if (!def || !(LINKABLE as readonly string[]).includes(connectorId))
    throw notFound('This connector cannot be linked from the app.');
  if (def.availability === 'unavailable')
    throw conflict(def.reason ?? `${def.name} is not available.`, 'unavailable');
  if (def.availability !== 'available') return;
  const ledger = await slotLedger(db);
  const status = slotStatus(def, ledger);
  if (!canAddFreeConnection(def, ledger) || (status.left !== null && status.left < count)) {
    throw conflict(
      `No free ${def.name} ${def.slotsAreLifetime ? 'logins' : 'connections'} left (${status.used} of ${status.total} used).`,
      'no_slots',
    );
  }
}

export async function linkOptions(env: Env): Promise<LinkOptionsResponse> {
  const ledger = await slotLedger(env.DB);
  const connectors: LinkConnectorOption[] = LINKABLE.map((id) => {
    const def = getConnector(id)!;
    const slots = slotStatus(def, ledger);
    const configured =
      id === 'plaid' ? isConfigured(env, id) && plaidEnabled(env) : isConfigured(env, id);
    let blockedReason: string | null = null;
    if (def.availability === 'unavailable') blockedReason = def.reason;
    else if (id === 'plaid' && !plaidEnabled(env))
      blockedReason = 'Plaid is off until you say so. Nothing is sent to Plaid.';
    else if (!isConfigured(env, id)) blockedReason = `Not set up yet: ${missingSecretsText(id)}.`;
    // A paid connector has no free slots to run out of (Lunch Flow: 0 of 0).
    else if (slots.exhausted && def.availability === 'available')
      blockedReason = 'No free slots left.';
    return {
      id,
      name: def.name,
      configured,
      blockedReason,
      slots: { total: slots.total, used: slots.used, left: slots.left, lifetime: slots.lifetime },
    };
  });
  const usable = (ids: readonly string[]) =>
    ids.filter(
      (id) =>
        (LINKABLE as readonly string[]).includes(id) &&
        getConnector(id)?.availability !== 'unavailable',
    );
  return {
    order: {
      bank: usable([...LINK_ORDER.bank, ...DIRECT.bank, ...LINK_ORDER.paidFallback]),
      brokerage: usable([...LINK_ORDER.brokerage, ...DIRECT.brokerage]),
      crypto: usable(LINK_ORDER.crypto),
      property: usable(PROPERTY_ORDER),
    },
    connectors,
    plaidEnabled: plaidEnabled(env),
    credentialsReady: Boolean(env.CREDENTIALS_SECRET),
  };
}

/** The context link helpers run in: this connector's Worker secrets, plus anything extra. */
export function linkContext(
  env: Env,
  connectorId: string,
  injectedFetch: typeof fetch | undefined,
  extra: Record<string, string> = {},
  now: () => Date = () => new Date(),
): ConnectorContext {
  return {
    secrets: { ...extra, ...workerSecretsFor(env, connectorId) },
    fetch: fetchForConnector(env, connectorId, injectedFetch) as unknown as FetchLike,
    now,
  };
}

export async function loadConnectionFor(
  db: D1Database,
  connectionId: string,
  connectorId: string,
): Promise<Connection> {
  const c = await selectOne(db, connectionsTable, 'id = ?', [connectionId]);
  if (!c || c.connectorId !== connectorId) throw notFound('Connection not found.');
  return c;
}

export function newLinkConnection(
  connectorId: string,
  institutionName: string,
  now: string,
): Connection {
  return {
    id: newId('conn'),
    connectorId,
    institutionName: institutionName.slice(0, 120) || getConnector(connectorId)?.name || 'Bank',
    status: 'syncing',
    lastSyncAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncCursor: null,
    accountIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Saves a finished login. A repair (connectionId) keeps the connection, its
 * accounts and history, merges the new credentials over the old ones and uses
 * no slot. A new login checks the free slots, stores the credentials first
 * (so a connection never exists without them), then adds the connection and
 * counts the slot. Either way the connection is left as "syncing": the app's
 * next sync call, or the five-minute cron, fetches its data.
 */
export async function finishLink(
  env: Env,
  input: {
    connectorId: string;
    institutionName: string;
    credentials: Credentials;
    connectionId?: string | null;
    now?: Date;
    reviewAccounts?: boolean;
  },
): Promise<{ connectionId: string; repaired: boolean }> {
  const now = nowIso(input.now);
  if (input.connectionId) {
    const c = await loadConnectionFor(env.DB, input.connectionId, input.connectorId);
    if (input.reviewAccounts) {
      const creds = await prepareCredentials(env, c.id, input.credentials);
      await env.DB.batch([creds, holdAccountReview(env.DB, c.id, now)]);
      return { connectionId: c.id, repaired: true };
    }
    await saveCredentials(env, c.id, input.credentials);
    await env.DB.prepare(
      "UPDATE connections SET status = 'syncing', last_error = NULL, updated_at = ? WHERE id = ?",
    )
      .bind(now, c.id)
      .run();
    return { connectionId: c.id, repaired: true };
  }
  await assertCanLink(env.DB, input.connectorId);
  const connection = newLinkConnection(input.connectorId, input.institutionName, now);
  await saveCredentials(env, connection.id, input.credentials, { replace: true });
  await env.DB.batch([
    insertStatement(env.DB, connectionsTable, connection),
    ...(input.reviewAccounts ? [holdAccountReview(env.DB, connection.id, now)] : []),
    env.DB.prepare(
      'INSERT INTO connector_slots (connector_id, used) VALUES (?, 1) ON CONFLICT (connector_id) DO UPDATE SET used = used + 1',
    ).bind(input.connectorId),
  ]);
  return { connectionId: connection.id, repaired: false };
}

export function holdAccountReview(db: D1Database, id: string, now: string) {
  return db
    .prepare(
      "UPDATE connections SET account_review = ?, status = 'syncing', last_error = NULL, updated_at = ? WHERE id = ?",
    )
    .bind(newId('mapping'), now, id);
}

/** Marks a repaired connection ready to sync, when the login itself did not change (Plaid update mode, a Sophtron question answered). */
export async function markRepaired(
  env: Env,
  connectionId: string,
  connectorId: string,
  now = new Date(),
) {
  const c = await loadConnectionFor(env.DB, connectionId, connectorId);
  await env.DB.prepare(
    "UPDATE connections SET status = 'syncing', last_error = NULL, updated_at = ? WHERE id = ?",
  )
    .bind(nowIso(now), c.id)
    .run();
  return { connectionId: c.id, repaired: true };
}

/**
 * Checks a pasted key with the adapter's cheap health call, before anything is
 * saved. Connectors with `skipCheck` (Questrade, Monobank, Fio) are checked by
 * their first sync instead.
 */
export async function checkKeys(
  env: Env,
  connectorId: KeyConnectorId,
  secrets: Record<string, string>,
  injectedFetch: typeof fetch | undefined,
  now: () => Date = () => new Date(),
): Promise<void> {
  if (KEY_LINKS[connectorId].skipCheck) return;
  const adapter = getAdapter(connectorId);
  if (!adapter?.checkHealth) return;
  const timestamp = nowIso(now());
  const probe: Connection = {
    id: 'conn_probe',
    connectorId,
    institutionName: connectorId,
    status: 'healthy',
    lastSyncAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncCursor: null,
    accountIds: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const status = await adapter.checkHealth(
    linkContext(env, connectorId, injectedFetch, secrets, now),
    probe,
  );
  const name = KEY_LINKS[connectorId].name;
  if (status === 'needs_repair') throw badRequest(KEY_LINKS[connectorId].rejected, 'link_input');
  if (status !== 'healthy')
    throw new ApiError(
      502,
      'provider_error',
      `Could not check the key with ${name}. Check that you pasted all of it, then try again.`,
    );
}
