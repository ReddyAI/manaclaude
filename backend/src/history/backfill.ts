import { fetchBankHistory, planTransactionSync, supportsBankHistory } from '@manaclaude/connectors';
import { addDays, applyRules, daysBetween } from '@manaclaude/shared';
import { z } from 'zod';
import { bulkInsertSpecs } from '../db/bulk';
import { actingAs, counted, NOT_NEW, noteSpec } from '../changes/record';
import { selectAll, selectOne } from '../db/table';
import { accountsTable, connectionsTable, rulesTable, transactionsTable } from '../db/tables';
import type { Env } from '../env';
import { linkContext } from '../link/service';
import { loadCredentials } from '../sync/credentials';
import { badRequest, conflict, notFound } from '../util/errors';
import { newId } from '../util/ids';
import { effectivePolicy, monthEnd } from './model';
import { historyGuards, historySnapshot, readPolicy, tokenFor, writeHistory } from './store';

export const backfillPreviewSchema = z
  .object({ accountId: z.string().min(1), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
  .strict();
export const backfillCommitSchema = backfillPreviewSchema.extend({
  previewToken: z.string().regex(/^[a-f0-9]{64}$/),
});

type Input = z.infer<typeof backfillPreviewSchema> & { previewToken?: string };
type Disposition = 'new' | 'existing' | 'possible_duplicate' | 'bank_review' | 'currency_mismatch';

export async function backfillBankMonth(
  env: Env,
  input: Input,
  deps: { fetch?: typeof fetch; now?: () => Date } = {},
) {
  const db = env.DB;
  const snapshot = await historySnapshot(db);
  const state = await readPolicy(db);
  const account = await selectOne(db, accountsTable, 'id = ?', [input.accountId]);
  if (!account) throw notFound('Account not found.');
  const now = (deps.now?.() ?? new Date()).toISOString();
  const policy = effectivePolicy(state.policy, account);
  if (
    !account.connectionId ||
    !account.externalId ||
    !policy?.replacementMonths.includes(input.month) ||
    input.month >= now.slice(0, 7)
  )
    throw badRequest(
      'Choose a completed replacement month saved for this connected bank account.',
      'invalid_backfill_month',
    );
  const connection = await selectOne(db, connectionsTable, 'id = ?', [account.connectionId]);
  if (!connection || !supportsBankHistory(connection.connectorId))
    throw badRequest('Use a bank statement for this connector.', 'unsupported_backfill');
  if (connection.status !== 'healthy')
    throw conflict('Finish syncing or repair this connection first.', 'backfill_unavailable');

  const start = input.month + '-01';
  const syncFrom = await db
    .prepare('SELECT bank_sync_from FROM accounts WHERE id = ?')
    .bind(account.id)
    .first<string>('bank_sync_from');
  if (syncFrom && start < syncFrom)
    throw badRequest(
      'Use a statement for months before this provider took over.',
      'invalid_backfill_month',
    );
  const end = monthEnd(input.month);
  const credentials = await loadCredentials(env, connection.id);
  const ctx = linkContext(env, connection.connectorId, deps.fetch, credentials, deps.now);
  const incoming = await fetchBankHistory(ctx, connection, {
    accountExternalId: account.externalId,
    start,
    endExclusive: addDays(end, 1),
  });
  const providerIds = JSON.stringify(incoming.map((t) => t.externalId));
  const existing = await selectAll(
    db,
    transactionsTable,
    'account_id = ? AND (date BETWEEN ? AND ? OR external_id IN (SELECT value FROM json_each(?)))',
    [account.id, addDays(start, -8), addDays(end, 8), providerIds],
  );
  const externalIds = new Set(
    existing
      .filter((t) => t.source === 'connector' && t.connectionId === connection.id)
      .map((t) => t.externalId),
  );
  const reviews = await db
    .prepare(
      "SELECT external_id FROM history_bank_reviews WHERE account_id = ? AND connection_id = ? AND status IN ('pending','skipped','kept') AND external_id IN (SELECT value FROM json_each(?))",
    )
    .bind(account.id, connection.id, providerIds)
    .all<{ external_id: string }>();
  const reviewed = new Set(reviews.results.map((r) => r.external_id));
  const overlapIds = new Set<string>();
  const overlaps = new Map<string, typeof existing>();
  for (const e of existing) {
    if (e.source === 'connector' && e.connectionId === connection.id && !e.pending) continue;
    if (e.externalId) overlapIds.add(e.externalId);
    if (e.splitParentId) continue;
    const key = e.currency + ':' + e.amount;
    const sameAmount = overlaps.get(key) ?? [];
    sameAmount.push(e);
    overlaps.set(key, sameAmount);
  }
  const rows = incoming.map((t) => {
    let disposition: Disposition = 'new';
    if (externalIds.has(t.externalId)) disposition = 'existing';
    else if (reviewed.has(t.externalId)) disposition = 'bank_review';
    else if (t.currency !== account.currency) disposition = 'currency_mismatch';
    else if (
      overlapIds.has(t.externalId) ||
      overlaps
        .get(t.currency + ':' + t.amount)
        ?.some((e) => Math.abs(daysBetween(e.date, t.date)) <= (e.pending ? 8 : 3))
    )
      disposition = 'possible_duplicate';
    return {
      externalId: t.externalId,
      date: t.date,
      amount: t.amount,
      currency: t.currency,
      name: t.rawName,
      disposition,
    };
  });
  const previewToken = await tokenFor([
    snapshot,
    state.version,
    account.id,
    connection.id,
    connection.updatedAt,
    input.month,
    incoming,
    rows,
  ]);
  const result = {
    accountId: account.id,
    month: input.month,
    coverage: 'unknown' as const,
    rows,
    previewToken,
  };
  if (!input.previewToken) return { ...result, added: 0 };
  if (input.previewToken !== previewToken)
    throw conflict(
      'History or the provider response changed. Preview the month again.',
      'backfill_changed',
    );

  const eligible = new Set(rows.filter((t) => t.disposition === 'new').map((t) => t.externalId));
  const plan = planTransactionSync({
    connectionId: connection.id,
    accounts: new Map([[account.externalId, account.id]]),
    existing: [],
    result: {
      transactions: incoming.filter((t) => eligible.has(t.externalId)),
      removedTransactionExternalIds: [],
      deltaOnly: true,
    },
    now,
    newId,
  });
  const rules = plan.inserts.length ? await selectAll(db, rulesTable, 'enabled = 1') : [];
  const inserts = plan.inserts.map((t) => applyRules(t, rules).transaction);
  const specs = bulkInsertSpecs(transactionsTable, inserts);
  if (specs.length > 20)
    throw badRequest(
      'This month exceeds the single-save limit. Use a statement with a shorter date range.',
      'backfill_too_large',
    );
  const [guard, release] = historyGuards(state.version, snapshot);
  const writes = [
    guard,
    {
      sql: `INSERT INTO history_write_guard (token, valid) SELECT ?, 0 WHERE NOT EXISTS
        (SELECT 1 FROM connections WHERE id = ? AND connector_id = ? AND status = 'healthy' AND updated_at = ?)`,
      params: [newId('history'), connection.id, connection.connectorId, connection.updatedAt],
      rows: 1,
    },
    ...specs,
    noteSpec({
      what: 'ran',
      kind: 'run',
      item: connection.id,
      title: `${account.name} ${input.month}`,
      detail: { counts: counted({ added: inserts.length }) },
    }),
    release,
  ];
  // A month from the bank is counted, like a sync's.
  await actingAs(db, { who: 'sync', name: connection.institutionName, skip: NOT_NEW }, () =>
    writeHistory(db, writes),
  );
  return { ...result, added: inserts.length };
}
