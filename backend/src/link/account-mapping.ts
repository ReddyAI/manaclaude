import { listBankAccounts, supportsBankHistory } from '@manaclaude/connectors';
import { addDays, type Account } from '@manaclaude/shared';
import { z } from 'zod';
import { fromRow } from '../db/table';
import { accountsTable, connectionsTable } from '../db/tables';
import type { Env } from '../env';
import { BANK_TYPES } from '../history/model';
import {
  historyGuards,
  historySnapshot,
  readPolicy,
  tokenFor,
  writeHistory,
} from '../history/store';
import { loadCredentials } from '../sync/credentials';
import { badRequest, conflict, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { linkContext } from './service';
import { credentialStateSql } from './writes';

export const accountMappingSchema = z
  .object({
    previewToken: z.string().regex(/^[a-f0-9]{64}$/),
    mappings: z
      .array(
        z
          .object({
            providerAccountId: z.string().min(1).max(500),
            accountId: z.string().min(1).max(200),
            syncFrom: z.iso.date(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();
type MappingInput = z.infer<typeof accountMappingSchema>;
type Candidate = {
  account: Account;
  newestDate: string | null;
  pendingReview: boolean;
  connectorId: string | null;
  underReview: boolean;
};

export async function reviewAccountMapping(
  env: Env,
  connectionId: string,
  deps: { now?: () => Date; fetch?: typeof fetch },
  input?: MappingInput,
) {
  const db = env.DB;
  const snapshot = await historySnapshot(db);
  const state = await readPolicy(db);
  const row = await db
    .prepare('SELECT * FROM connections WHERE id = ?')
    .bind(connectionId)
    .first<Record<string, unknown>>();
  if (!row) throw notFound('Connection not found.');
  const connection = fromRow(connectionsTable, row);
  if (!supportsBankHistory(connection.connectorId))
    throw badRequest(
      'Account mapping is available for SimpleFIN and Sophtron.',
      'account_mapping_unsupported',
    );
  const mappings =
    input?.mappings
      .slice()
      .sort((a, b) => a.providerAccountId.localeCompare(b.providerAccountId)) ?? [];
  const replay = input ? JSON.stringify({ previewToken: input.previewToken, mappings }) : null;
  const hold = typeof row.account_review === 'string' ? row.account_review : null;
  if (!hold) {
    if (replay && row.account_review_result === replay)
      return { connectionId, mappings, replayed: true };
    throw conflict(
      'This connection has no open account mapping review.',
      'account_mapping_unavailable',
    );
  }
  if (connection.status === 'disconnected')
    throw conflict(
      'Repair this connection before reviewing its accounts.',
      'account_mapping_unavailable',
    );

  const credentialState = await db
    .prepare(credentialStateSql)
    .bind(connectionId)
    .first<string>('state');
  const ctx = linkContext(
    env,
    connection.connectorId,
    deps.fetch,
    await loadCredentials(env, connectionId),
    deps.now,
  );
  const discovered = await listBankAccounts(ctx, connection);
  const providerAccounts = discovered
    .map((a) => ({
      providerAccountId: a.externalId,
      name: a.name,
      institutionName: a.institutionName,
      mask: a.mask,
      type: a.type,
      currency: a.currency,
    }))
    .sort((a, b) => a.providerAccountId.localeCompare(b.providerAccountId));
  const observed = new Set(providerAccounts.map((a) => a.providerAccountId));
  if (observed.has('') || observed.size !== providerAccounts.length)
    throw conflict(
      'The provider returned ambiguous account IDs. Try the review again.',
      'account_mapping_unavailable',
    );

  const retired = await db
    .prepare('SELECT external_id FROM retired_bank_accounts WHERE connection_id = ?')
    .bind(connectionId)
    .all<{ external_id: string }>();
  const retiredIds = new Set(retired.results.map((r) => r.external_id));
  const rows = await db
    .prepare(
      `SELECT a.*, c.connector_id, c.account_review,
      (SELECT max(t.date) FROM transactions t WHERE t.account_id = a.id) AS newest_date,
      EXISTS (SELECT 1 FROM history_bank_reviews r WHERE r.account_id = a.id AND r.status = 'pending') AS pending_review
    FROM accounts a LEFT JOIN connections c ON a.connection_id = c.id
    WHERE a.type IN (SELECT value FROM json_each(?)) OR a.connection_id = ? ORDER BY a.id`,
    )
    .bind(JSON.stringify([...BANK_TYPES]), connectionId)
    .all<Record<string, unknown>>();
  const candidates: Candidate[] = rows.results.map((r) => ({
    account: fromRow(accountsTable, r),
    newestDate: r.newest_date as string | null,
    pendingReview: r.pending_review === 1,
    connectorId: r.connector_id as string | null,
    underReview: r.account_review != null,
  }));
  const candidateById = new Map(candidates.map((c) => [c.account.id, c]));
  const discoverable = providerAccounts.map((provider) => {
    const linked = candidates.find(
      ({ account }) =>
        account.connectionId === connectionId && account.externalId === provider.providerAccountId,
    );
    const retired = retiredIds.has(provider.providerAccountId);
    return {
      ...provider,
      linkedAccountId: linked?.account.id ?? null,
      retired,
      candidates:
        linked || retired || !BANK_TYPES.has(provider.type)
          ? []
          : candidates
              .filter(
                ({ account, pendingReview, connectorId, underReview }) =>
                  !pendingReview &&
                  account.currency === provider.currency &&
                  account.type === provider.type &&
                  (account.connectionId === null
                    ? account.externalId === null
                    : connectorId !== null &&
                      supportsBankHistory(connectorId) &&
                      (account.connectionId === connectionId
                        ? !observed.has(account.externalId ?? '')
                        : !underReview)),
              )
              .map(({ account, connectorId, newestDate }) => ({
                accountId: account.id,
                name: account.name,
                institutionName: account.institutionName,
                mask: account.mask,
                connectionId: account.connectionId,
                connectorId,
                earliestSyncFrom: newestDate ? addDays(newestDate, 1) : null,
              })),
    };
  });
  const previewToken = await tokenFor([hold, credentialState, state.version, discoverable]);
  if (!input) return { connectionId, providerAccounts: discoverable, previewToken };
  if (input.previewToken !== previewToken)
    throw conflict(
      'The account review changed. Preview the connection again.',
      'account_mapping_changed',
    );
  if (
    new Set(mappings.map((m) => m.providerAccountId)).size !== mappings.length ||
    new Set(mappings.map((m) => m.accountId)).size !== mappings.length
  )
    throw badRequest(
      'Each provider account and existing account can only be selected once.',
      'invalid_account_mapping',
    );
  for (const m of mappings) {
    const provider = discoverable.find((a) => a.providerAccountId === m.providerAccountId);
    const candidate = provider?.candidates.find((c) => c.accountId === m.accountId);
    if (
      !candidate ||
      (candidate.earliestSyncFrom !== null && m.syncFrom < candidate.earliestSyncFrom)
    )
      throw badRequest(
        'Choose a compatible account and a start date after all of its saved transactions.',
        'invalid_account_mapping',
      );
  }

  // Connecting a manual account activates the default source policy for its history.
  const newlyGoverned = mappings.filter(
    (m) => candidateById.get(m.accountId)?.account.connectionId === null,
  );
  if (state.policy.defaultCutoff && newlyGoverned.length) {
    const incompatible = await db
      .prepare(
        `SELECT 1 FROM transactions t
      LEFT JOIN imports i ON i.id = t.import_id AND i.status = 'committed'
      LEFT JOIN transactions p ON p.id = t.split_parent_id
      WHERE t.account_id IN (SELECT value FROM json_each(?1)) AND t.source = 'import' AND (
        (t.date >= ?2 AND (json_extract(i.preview, '$.sourceFormat') = 'monefy'
          OR (i.id IS NULL AND substr(coalesce(p.external_id, t.external_id), 1, 7) = 'monefy:')))
        OR (t.date < ?2 AND i.format IN ('csv', 'ofx', 'qif', 'pdf')
          AND json_extract(i.preview, '$.sourceFormat') IS NOT 'monefy')
      ) LIMIT 1`,
      )
      .bind(JSON.stringify(newlyGoverned.map((m) => m.accountId)), state.policy.defaultCutoff)
      .first();
    if (incompatible)
      throw conflict(
        'Saved imports conflict with the default History sources cutoff. Choose compatible dates first.',
        'account_mapping_history_conflict',
      );
  }

  const now = nowIso(deps.now?.());
  const mapped = JSON.stringify(mappings);
  const previous = JSON.stringify(
    mappings.flatMap((m) => {
      const a = candidateById.get(m.accountId)!.account;
      return a.connectionId && a.externalId
        ? [{ connectionId: a.connectionId, externalId: a.externalId, accountId: a.id }]
        : [];
    }),
  );
  const [guard, release] = historyGuards(state.version, snapshot);
  const loginGuard = `${guard.params[0]}_login`;
  await writeHistory(db, [
    guard,
    {
      sql: `INSERT INTO history_write_guard (token, valid) VALUES (?1, CASE WHEN
        (SELECT account_review FROM connections WHERE id = ?2 AND status != 'disconnected') = ?3
        AND (${credentialStateSql.replace('?', '?2')}) IS ?4 THEN 1 ELSE 0 END)`,
      params: [loginGuard, connectionId, hold, credentialState],
      rows: 1,
    },
    {
      sql: `INSERT INTO retired_bank_accounts (connection_id, external_id, account_id)
        SELECT json_extract(value, '$.connectionId'), json_extract(value, '$.externalId'),
               json_extract(value, '$.accountId') FROM json_each(?)`,
      params: [previous],
      rows: mappings.length,
    },
    {
      sql: `UPDATE accounts AS a SET connection_id = ?, external_id = m.provider_id,
        bank_sync_from = m.sync_from, updated_at = ?
        FROM (SELECT json_extract(value, '$.accountId') AS account_id,
          json_extract(value, '$.providerAccountId') AS provider_id,
          json_extract(value, '$.syncFrom') AS sync_from FROM json_each(?)) AS m
        WHERE a.id = m.account_id`,
      params: [connectionId, now, mapped],
      rows: mappings.length,
    },
    {
      sql: `UPDATE connections AS c SET account_ids = (SELECT json_group_array(id) FROM
        (SELECT id FROM accounts WHERE connection_id = c.id ORDER BY id))
        WHERE c.id = ? OR c.id IN (SELECT json_extract(value, '$.connectionId') FROM json_each(?))`,
      params: [connectionId, previous],
      rows: 1,
    },
    {
      sql: `UPDATE connections SET account_review = NULL, account_review_result = ?, status = 'syncing',
        last_error = NULL, updated_at = ?, sync_cursor = CASE WHEN ? THEN NULL ELSE sync_cursor END
        WHERE id = ?`,
      params: [replay, now, mappings.length ? 1 : 0, connectionId],
      rows: 1,
    },
    { ...release, params: [loginGuard] },
    release,
  ]);
  return { connectionId, mappings, replayed: false };
}
