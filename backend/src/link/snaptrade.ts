import { bulkInsertSpecs, toStatement } from '../db/bulk';
import { connectionsTable } from '../db/tables';
import { listSnaptradeAuthorizations, type SnaptradeUser } from '@manaclaude/connectors';
import type { ConnectorContext, LinkDoneResponse } from '@manaclaude/shared';
import type { Env } from '../env';
import { loadCredentials, prepareCredentials, type Credentials } from '../sync/credentials';
import { conflict } from '../util/errors';
import { nowIso } from '../util/ids';
import { assertCanLink, loadConnectionFor, newLinkConnection } from './service';
import { sessionSecret, type LinkSession } from './sessions';
import { credentialStateSql, LinkWriteChanged, writeLink } from './writes';

const unfinished = () =>
  conflict(
    'SnapTrade has not confirmed that this saved brokerage login is enabled. This connection still needs repair. Finish reconnecting it in SnapTrade, then try Done again.',
    'repair_not_finished',
  );

export async function snaptradeRepairCredentials(
  env: Env,
  connectionId: string,
): Promise<Credentials> {
  const creds = await loadCredentials(env, connectionId);
  if (
    !creds.SNAPTRADE_AUTHORIZATION_ID ||
    !creds.SNAPTRADE_USER_ID ||
    !creds.SNAPTRADE_USER_SECRET
  ) {
    throw unfinished();
  }
  return creds;
}

function openSession(session: LinkSession, timestamp: string) {
  return {
    sql: "EXISTS (SELECT 1 FROM link_sessions WHERE id = ? AND status IN ('pending', 'returned') AND expires_at >= ?)",
    params: [session.id, timestamp],
  };
}

function saveCompletion(
  env: Env,
  session: LinkSession,
  result: LinkDoneResponse,
  timestamp: string,
) {
  return env.DB.prepare(
    "UPDATE link_sessions SET status = 'done', completion_json = ?, updated_at = ? WHERE id = ?",
  ).bind(JSON.stringify(result), timestamp, session.id);
}

// A second browser session may finish while credentials are being checked. Fence new
// connections, credential replacements and changes to the slot ledger in the same batch.
const brokerageState = `SELECT json_array(
  (SELECT used FROM connector_slots WHERE connector_id = 'snaptrade'),
  (SELECT json_group_array(json_array(id, iv)) FROM (
    SELECT c.id, k.iv FROM connections c LEFT JOIN connection_credentials k ON k.connection_id = c.id
    WHERE c.connector_id = 'snaptrade' ORDER BY c.id
  ))) AS state`;

export async function completeSnaptradeLogin(
  env: Env,
  session: LinkSession,
  ctx: ConnectorContext,
  user: SnaptradeUser,
  now: () => Date,
): Promise<LinkDoneResponse> {
  const authorizations = await listSnaptradeAuthorizations(ctx, user);
  if (new Set(authorizations.map((a) => a.id)).size !== authorizations.length)
    throw conflict(
      'The brokerage list contains repeated authorizations. Retry after refreshing SnapTrade.',
      'ambiguous_authorization',
    );
  const state = await env.DB.prepare(brokerageState).first<string>('state');
  const { results } = await env.DB.prepare(
    "SELECT id FROM connections WHERE connector_id = 'snaptrade'",
  ).all<{ id: string }>();
  const linked = new Set<string>();
  for (const { id } of results) {
    const creds = await loadCredentials(env, id);
    if (creds.SNAPTRADE_AUTHORIZATION_ID) linked.add(creds.SNAPTRADE_AUTHORIZATION_ID);
  }
  const fresh = authorizations.filter((a) => !a.disabled && !linked.has(a.id));
  if (!fresh.length)
    throw conflict(
      'No new brokerage found yet. Finish connecting in the SnapTrade window, then tap Done again.',
      'not_finished',
    );
  await assertCanLink(env.DB, 'snaptrade', fresh.length);
  const timestamp = nowIso(now());
  const connections = fresh.map((a) => newLinkConnection('snaptrade', a.name, timestamp));
  const credentials = await Promise.all(
    connections.map((c, i) =>
      prepareCredentials(
        env,
        c.id,
        {
          SNAPTRADE_USER_ID: user.userId,
          SNAPTRADE_USER_SECRET: user.userSecret,
          SNAPTRADE_AUTHORIZATION_ID: fresh[i]!.id,
        },
        { replace: true },
      ),
    ),
  );
  const result = { connectionIds: connections.map((c) => c.id), repaired: false };
  try {
    await writeLink(
      env.DB,
      [openSession(session, nowIso(now())), { sql: `(${brokerageState}) IS ?`, params: [state] }],
      [
        ...bulkInsertSpecs(connectionsTable, connections).map((s) => toStatement(env.DB, s)),
        ...credentials,
        env.DB.prepare(
          "INSERT INTO connector_slots (connector_id, used) VALUES ('snaptrade', ?) ON CONFLICT (connector_id) DO UPDATE SET used = used + excluded.used",
        ).bind(connections.length),
        saveCompletion(env, session, result, timestamp),
      ],
    );
  } catch (error) {
    if (error instanceof LinkWriteChanged)
      throw conflict(
        'This brokerage list or sign-in changed. Reload Accounts and try again.',
        'connection_changed',
      );
    throw error;
  }
  return result;
}

export async function completeSnaptradeRepair(
  env: Env,
  session: LinkSession,
  ctx: ConnectorContext,
  now: () => Date,
): Promise<LinkDoneResponse> {
  const connectionId = session.connectionId!;
  await loadConnectionFor(env.DB, connectionId, 'snaptrade');
  const state = await env.DB.prepare(credentialStateSql).bind(connectionId).first<string>('state');
  const creds = await snaptradeRepairCredentials(env, connectionId);
  const original = await sessionSecret(env, session.id);
  // Pre-migration sessions have no snapshot. They still verify the exact current
  // saved authorization; new sessions also bind completion to the portal's login.
  if (
    Object.keys(original).length &&
    ['SNAPTRADE_AUTHORIZATION_ID', 'SNAPTRADE_USER_ID', 'SNAPTRADE_USER_SECRET'].some(
      (key) => original[key] !== creds[key],
    )
  ) {
    throw conflict(
      'This connection changed after the repair started. Start repair again.',
      'connection_changed',
    );
  }
  const auths = await listSnaptradeAuthorizations(ctx, {
    userId: creds.SNAPTRADE_USER_ID!,
    userSecret: creds.SNAPTRADE_USER_SECRET!,
  });
  const matching = auths.filter((a) => a.id === creds.SNAPTRADE_AUTHORIZATION_ID);
  if (matching.length !== 1 || matching[0]!.disabled) throw unfinished();
  const result = { connectionIds: [connectionId], repaired: true };
  const timestamp = nowIso(now());
  try {
    await writeLink(
      env.DB,
      [
        openSession(session, timestamp),
        {
          sql: `EXISTS (SELECT 1 FROM connections WHERE id = ? AND connector_id = 'snaptrade') AND (${credentialStateSql}) IS ?`,
          params: [connectionId, connectionId, state],
        },
      ],
      [
        env.DB.prepare(
          "UPDATE connections SET status = 'syncing', last_error = NULL, updated_at = ? WHERE id = ?",
        ).bind(timestamp, connectionId),
        saveCompletion(env, session, result, timestamp),
        env.DB.prepare('DELETE FROM connection_credentials WHERE connection_id = ?').bind(
          session.id,
        ),
      ],
    );
  } catch (error) {
    if (error instanceof LinkWriteChanged)
      throw conflict(
        'The connection or repair attempt changed. Reload Accounts before trying again.',
        'connection_changed',
      );
    throw error;
  }
  return result;
}
