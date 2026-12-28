import {
  afterSyncSuccess,
  planAccountSync,
  planInvestmentSync,
  planTransactionSync,
  ProviderDataError,
  supportsBankHistory,
  type IdFactory,
} from '@manaclaude/connectors';
import {
  applyRules,
  type Connection,
  type Id,
  type SyncResult,
  type Transaction,
} from '@manaclaude/shared';
import { fromRow, selectAll, updateStatement } from '../db/table';
import {
  bulkByIdsSpecs,
  bulkInsertSpecs,
  bulkUpdateSpecs,
  runSpecs,
  toStatement,
  type StatementSpec,
} from '../db/bulk';
import type { QueryBudget } from '../db/meter';
import { counted, noteSpec } from '../changes/record';
import {
  accountsTable,
  activitiesTable,
  balanceSnapshotsTable,
  categoriesTable,
  connectionsTable,
  holdingsTable,
  pricesTable,
  rulesTable,
  securitiesTable,
  taxLotsTable,
  transactionsTable,
} from '../db/tables';
import { conflict } from '../util/errors';
import { BANK_TYPES, bankOwns, effectivePolicy } from '../history/model';
import { historyGuards, historySnapshot, readPolicy, writeHistory } from '../history/store';
import { bankReviewsTable } from '../history/reviews';
import { filterBankResult, reviewBankPlan } from '../history/sync';
import { newId, nowIso } from '../util/ids';
import { recordAtmWithdrawals } from '../services/cash';
import { matchOrders } from '../services/orders';
import { matchTransfers } from '../services/matcher';
import { runMoneyBackMatcher } from '../services/money-back';
import {
  archiveInvestmentChanges,
  investmentRevision,
  investmentGuards,
  advanceInvestmentRevision,
} from './investments';
import { clearRetrySpec, retryStatement } from './retries';

export interface SyncSummary {
  accountsCreated: number;
  historyPolicy: {
    version: number;
    excluded: number;
    pendingReview: number;
    skippedByReview: number;
    coverage: 'unknown';
  };
  inserted: number;
  updated: number;
  removed: number;
  linked: number;
  suggested: number;
  /** Holdings added or refreshed by the investment plan. */
  holdings: number;
  /** Investment activities added or refreshed. */
  activities: number;
  /** Things the planners noticed (account in another connection, odd currency...). */
  warnings: string[];
  /**
   * Transactions and activities still to write. A long first sync stops after
   * maxRows rows; the connection stays "syncing" with its old cursor, and the
   * next sync (the app's next call or the five-minute cron) reads the same
   * window again and continues where this one stopped.
   */
  remaining: number;
  /** True when remaining > 0 and another sync call should follow. */
  more: boolean;
}

export interface ApplyOptions {
  /** Investment revision captured before fetching the provider. */
  investmentRevision?: string;
  accountMappingResult?: string | null;
  /** Queries this call may still spend. Without one, nothing is held back. */
  budget?: QueryBudget;
  /** Most new transactions and activities written in one call (CPU and queries on the Free plan). */
  maxRows?: number;
}

/** New rows written per sync call. Three steps for the 3,000-row test fixture. */
export const MAX_ROWS_PER_SYNC = 1200;

/**
 * Queries kept back for the steps after the data is saved: ATM cash deposits
 * (about 9) and the transfer matcher (5 reads, up to 3 writes).
 */
export const AFTER_SYNC_RESERVE = 18;

const idFactory: IdFactory = (kind) => newId(kind);

function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(',');
}

/** Turns a provider category label into a category, only for rows with none and no user edit. */
export function categoryFromHint(
  txn: Transaction,
  hint: string | undefined,
  categoryByName: ReadonlyMap<string, Id>,
): Partial<Transaction> | null {
  if (!hint || txn.categoryId || txn.userEditedFields.includes('categoryId')) return null;
  const id = categoryByName.get(hint.toLowerCase());
  return id ? { categoryId: id, categorySource: 'provider' } : null;
}

const newestFirst = (a: { date: string }, b: { date: string }) =>
  a.date < b.date ? 1 : a.date > b.date ? -1 : 0;

/**
 * Applies a connector's SyncResult to D1 using session D's planners:
 * planAccountSync (accounts, balances, snapshots), planTransactionSync
 * (inserts, updates, removals) and planInvestmentSync (securities, holdings,
 * lots, activities).
 *
 * Writes are multi-row statements (db/bulk.ts), so the cost in D1 queries
 * depends on the number of tables touched, not the number of rows. Rules run
 * in memory on the new rows before they are written. New transactions and
 * activities go in newest first, at most `maxRows` per call: when more are
 * left, the connection is saved as "syncing" without moving its cursor, so the
 * next call fetches the same window, sees the rows already written as existing
 * (no duplicates) and writes the next part. Only the last part moves the
 * cursor and marks the connection healthy, and only then do ATM deposits and
 * the transfer matcher run.
 */
export async function applySyncResult(
  db: D1Database,
  connection: Connection,
  result: SyncResult,
  now = nowIso(),
  opts: ApplyOptions = {},
): Promise<SyncSummary> {
  // These connectors compute the account balance from the positions themselves.
  // An incomplete valuation must leave the previous total and sync cursor intact.
  if (
    (connection.connectorId === 'coinbase' || connection.connectorId === 'wazirx') &&
    result.holdingsSnapshots?.some((s) => s.status === 'partial')
  ) {
    throw new ProviderDataError(connection.connectorId, 'incomplete valuation');
  }
  const hasInvestments =
    result.holdings.length > 0 ||
    result.activities.length > 0 ||
    (result.holdingsSnapshots ?? []).some((s) => s.status === 'complete');
  const investmentBaseline =
    opts.investmentRevision ?? (hasInvestments ? await investmentRevision(db) : undefined);
  const warnings: string[] = [];
  const maxRows = opts.maxRows ?? MAX_ROWS_PER_SYNC;

  // -- reads ---------------------------------------------------------------------
  const mappingFence =
    opts.accountMappingResult === undefined
      ? undefined
      : { id: connection.id, mappingResult: opts.accountMappingResult };
  // Normal bank syncs carry the connection's review state. Direct portfolio
  // plans have no bank identities to move and keep their existing query budget.
  const bankConnector =
    supportsBankHistory(connection.connectorId) &&
    (mappingFence !== undefined || result.accounts.some((account) => BANK_TYPES.has(account.type)));
  const accountState = bankConnector ? await readPolicy(db) : undefined;
  const accountSnapshot = bankConnector ? await historySnapshot(db) : undefined;
  const accountRows = await db
    .prepare(
      `SELECT a.*, c.connector_id
    FROM accounts a LEFT JOIN connections c ON c.id = a.connection_id`,
    )
    .all<Record<string, unknown>>();
  const allAccounts = accountRows.results.map((row) => fromRow(accountsTable, row));
  const sameProviderConnections = new Set(
    accountRows.results
      .filter((row) => row.connector_id === connection.connectorId || row.connector_id === null)
      .map((row) => row.connection_id as string),
  );
  const syncFrom = new Map(
    accountRows.results
      .filter(
        (row) => row.connection_id === connection.id && typeof row.bank_sync_from === 'string',
      )
      .map((row) => [row.id as string, row.bank_sync_from as string]),
  );
  if (bankConnector) {
    const retired = await db
      .prepare('SELECT external_id FROM retired_bank_accounts WHERE connection_id = ?')
      .bind(connection.id)
      .all<{ external_id: string }>();
    const blocked = new Set(retired.results.map((row) => row.external_id));
    const attached = new Map(
      allAccounts.filter((a) => a.externalId && syncFrom.has(a.id)).map((a) => [a.externalId, a]),
    );
    for (const p of result.accounts) {
      const a = attached.get(p.externalId);
      if (a && (a.currency !== p.currency || a.type !== p.type)) {
        warnings.push(
          `${a.name}: provider account type or currency changed. Balance and transactions held.`,
        );
        blocked.add(p.externalId);
      }
    }
    result = {
      ...result,
      accounts: result.accounts.filter((a) => !blocked.has(a.externalId)),
      // A bank account mapping is for balances and transactions. Portfolio identity is separate.
      holdings: result.holdings.filter((r) => !attached.has(r.accountExternalId)),
      activities: result.activities.filter((r) => !attached.has(r.accountExternalId)),
      holdingsSnapshots: result.holdingsSnapshots?.filter(
        (r) => !attached.has(r.accountExternalId),
      ),
    };
  }
  const accountPlan = planAccountSync({
    connectionId: connection.id,
    institutionName: connection.institutionName,
    existing: allAccounts,
    sameProviderConnections,
    result,
    now,
    newId: idFactory,
  });
  for (const c of accountPlan.conflicts) {
    warnings.push(
      `Account ${c.externalId} already belongs to another connection and was not synced.`,
    );
  }
  warnings.push(...accountPlan.warnings);
  const syncedAccountIds = [...accountPlan.accountIds.values()];
  const connectionAccountIds = [
    ...new Set([
      ...allAccounts.filter((a) => a.connectionId === connection.id).map((a) => a.id),
      ...accountPlan.inserts.map((a) => a.id),
    ]),
  ];
  const accountSpecs: StatementSpec[] = [
    ...bulkInsertSpecs(accountsTable, accountPlan.inserts),
    ...bulkUpdateSpecs(
      accountsTable,
      accountPlan.updates.map((u) => ({ key: { id: u.id }, changes: u.changes })),
    ),
    ...bulkInsertSpecs(balanceSnapshotsTable, accountPlan.balanceSnapshots, 'upsert'),
  ];

  const refreshed = accountPlan.balanceSnapshots.filter((s) => syncFrom.has(s.accountId));
  if (refreshed.length)
    accountSpecs.push({
      sql: `INSERT INTO manual_balance_overrides (account_id, current_balance_known)
      SELECT value, 1 FROM json_each(?) WHERE value IN (SELECT account_id FROM manual_account_details
        UNION SELECT account_id FROM manual_balance_overrides)
      ON CONFLICT(account_id) DO UPDATE SET current_balance_known = 1`,
      params: [JSON.stringify(refreshed.map((s) => s.accountId))],
      rows: refreshed.length,
    });

  // Current balances are an independent observation, even when transaction writes
  // are excluded or a concurrent policy/review change makes the data batch retry.
  if (accountSpecs.length && accountState) {
    const [guard, release] = historyGuards(accountState.version, accountSnapshot, mappingFence);
    await writeHistory(db, [guard, ...accountSpecs, release]);
  } else {
    await runSpecs(db, accountSpecs);
  }
  const historyState = await readPolicy(db);
  const historyStateAtRead =
    historyState.version > 0 || hasInvestments || bankConnector
      ? await historySnapshot(db)
      : undefined;
  // Re-read identity AFTER the revision: account planning/balance writes preceded
  // this fence. Otherwise a concurrent account-kind/connection edit could be
  // hidden by capturing its new revision while still filtering with old accounts.
  const effectiveAccounts = await selectAll(db, accountsTable);
  if (
    [...accountPlan.accountIds].some(
      ([externalId, id]) =>
        !effectiveAccounts.some(
          (a) => a.id === id && a.externalId === externalId && a.connectionId === connection.id,
        ),
    )
  )
    throw conflict(
      'Account identity changed during sync. Retry with current accounts.',
      'history_policy_changed',
    );
  const controlled = new Set(
    effectiveAccounts.filter((a) => effectivePolicy(historyState.policy, a)).map((a) => a.id),
  );
  const filtered = filterBankResult(
    historyState.policy,
    effectiveAccounts,
    accountPlan.accountIds,
    result,
  );
  const existing =
    syncedAccountIds.length === 0
      ? []
      : await selectAll(
          db,
          transactionsTable,
          `account_id IN (${placeholders(syncedAccountIds.length)})`,
          syncedAccountIds,
        );
  const archivedIds = new Set<string>();
  const mappingKey = (accountId: string, externalId: string) =>
    JSON.stringify([accountId, externalId]);
  for (const t of existing) {
    const start = syncFrom.get(t.accountId);
    if (
      start &&
      t.date < start &&
      t.source === 'connector' &&
      t.connectionId === connection.id &&
      t.externalId
    )
      archivedIds.add(mappingKey(t.accountId, t.externalId));
  }
  const transactionResult = {
    ...filtered.result,
    transactions: filtered.result.transactions.filter((t) => {
      const id = accountPlan.accountIds.get(t.accountExternalId);
      const start = id && syncFrom.get(id);
      return !id || !start || (t.date >= start && !archivedIds.has(mappingKey(id, t.externalId)));
    }),
  };
  let txnPlan = planTransactionSync({
    connectionId: connection.id,
    accounts: accountPlan.accountIds,
    existing: existing.filter((t) => {
      const account = effectiveAccounts.find((a) => a.id === t.accountId)!;
      const start = syncFrom.get(t.accountId);
      if (start && (t.source !== 'connector' || t.connectionId !== connection.id || t.date < start))
        return false;
      return (
        bankOwns(historyState.policy, account, t.date) !== false &&
        !filtered.rejected.has(`${t.accountId}:${t.externalId}`)
      );
    }),
    result: transactionResult,
    options: controlled.size ? { claimUnlinked: false, heuristicPendingMatch: false } : undefined,
    now,
    newId: idFactory,
  });
  const reviews =
    historyState.version > 0
      ? await selectAll(
          db,
          bankReviewsTable,
          'connection_id = ? AND account_id IN (SELECT value FROM json_each(?))',
          [connection.id, JSON.stringify(syncedAccountIds)],
        )
      : [];
  const reviewPlan = await reviewBankPlan(
    historyState.policy,
    effectiveAccounts,
    txnPlan,
    existing,
    reviews,
    result.removedTransactionExternalIds,
    filtered.rejected,
    now,
  );
  txnPlan = reviewPlan.plan;
  if (filtered.excluded)
    warnings.push(
      `${filtered.excluded} bank transactions excluded by source periods. Balances remain current; history coverage is unknown.`,
    );
  if (reviewPlan.queued.length)
    warnings.push(
      `${reviewPlan.queued.length} bank transactions await purchase/posting-date duplicate review. Read /v1/history-policy/bank-reviews; they have not been saved as transactions.`,
    );
  const [historyGuard, historyRelease] = historyGuards(
    historyState.version,
    historyStateAtRead,
    mappingFence,
  );
  const [categories, rules] =
    txnPlan.inserts.length > 0
      ? await Promise.all([
          selectAll(db, categoriesTable),
          selectAll(db, rulesTable, 'enabled = 1'),
        ])
      : [[], []];
  const categoryByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
  const allInserts = txnPlan.inserts
    .map((t) => {
      const hint = t.externalId ? txnPlan.categoryHints[t.externalId] : undefined;
      const fromHint = categoryFromHint(t, hint, categoryByName);
      const withHint = fromHint ? { ...t, ...fromHint } : t;
      return rules.length > 0 ? applyRules(withHint, rules).transaction : withHint;
    })
    .sort(newestFirst);

  // -- investments (reads) ----------------------------------------------------------
  let inv: ReturnType<typeof planInvestmentSync> | null = null;
  const archive: StatementSpec[] = [];
  if (hasInvestments) {
    const ph = placeholders(syncedAccountIds.length);
    const [securities, holdings, taxLots, activities] = await Promise.all([
      selectAll(db, securitiesTable),
      syncedAccountIds.length
        ? selectAll(db, holdingsTable, `account_id IN (${ph})`, syncedAccountIds)
        : [],
      syncedAccountIds.length
        ? selectAll(
            db,
            taxLotsTable,
            `holding_id IN (SELECT id FROM holdings WHERE account_id IN (${ph}))`,
            syncedAccountIds,
          )
        : [],
      syncedAccountIds.length
        ? selectAll(db, activitiesTable, `account_id IN (${ph})`, syncedAccountIds)
        : [],
    ]);
    inv = planInvestmentSync({
      connectionId: connection.id,
      connectorId: connection.connectorId,
      accounts: accountPlan.accountIds,
      securities,
      holdings,
      taxLots,
      activities,
      result,
      now,
      newId: idFactory,
    });
    warnings.push(...inv.warnings);
    archive.push(...archiveInvestmentChanges(inv, holdings, taxLots, connection.id, now));
  }
  const allActivityInserts = [...(inv?.activityInserts ?? [])].sort(newestFirst);

  // -- what fits in this call ------------------------------------------------------------
  const byId = new Map(existing.map((t) => [t.id, t]));
  const removals = txnPlan.removals.filter((r) => !byId.get(r.id)?.isSplitParent);
  const keepIds = removals
    .filter((r) => r.hadUserEdits || (byId.get(r.id)?.receiptId ?? null) !== null)
    .map((r) => r.id);
  const deleteIds = removals.map((r) => r.id).filter((id) => !keepIds.includes(id));
  const removedIds = removals.map((r) => r.id);

  const build = (txnCount: number, actCount: number, reviewCount: number) => {
    const inserts = allInserts.slice(0, txnCount);
    const activityInserts = allActivityInserts.slice(0, actCount);
    const txnSpecs: StatementSpec[] = [
      ...bulkInsertSpecs(transactionsTable, inserts, 'ignore'),
      ...bulkUpdateSpecs(
        transactionsTable,
        txnPlan.updates.map((u) => ({ key: { id: u.id }, changes: u.changes })),
      ),
      // A split the user made stays whole; a row they touched or attached a receipt to is kept, out of reports.
      ...bulkByIdsSpecs(
        "UPDATE transfer_links SET status = 'rejected', updated_at = ? WHERE status != 'rejected' AND (out_transaction_id IN (SELECT value FROM json_each(?2)) OR in_transaction_id IN (SELECT value FROM json_each(?2)))",
        removedIds,
        [now],
      ),
      ...bulkByIdsSpecs(
        'UPDATE transactions SET transfer_link_id = NULL WHERE transfer_link_id IN (SELECT id FROM transfer_links WHERE out_transaction_id IN (SELECT value FROM json_each(?1)) OR in_transaction_id IN (SELECT value FROM json_each(?1)))',
        removedIds,
      ),
      ...bulkByIdsSpecs(
        'UPDATE transactions SET excluded = 1, updated_at = ? WHERE id IN (SELECT value FROM json_each(?2))',
        keepIds,
        [now],
      ),
      ...bulkByIdsSpecs(
        'DELETE FROM transactions WHERE id IN (SELECT value FROM json_each(?1)) OR split_parent_id IN (SELECT value FROM json_each(?1))',
        deleteIds,
      ),
    ];
    const invSpecs: StatementSpec[] = inv
      ? [
          ...bulkInsertSpecs(securitiesTable, inv.securityInserts, 'ignore'),
          // Defer inventory/basis changes until all incoming activities can be
          // committed with them. Continuations retain the old current portfolio.
          ...(actCount === allActivityInserts.length
            ? [
                ...archive,
                ...bulkInsertSpecs(holdingsTable, inv.holdingInserts),
                ...bulkUpdateSpecs(
                  holdingsTable,
                  inv.holdingUpdates.map((u) => ({ key: { id: u.id }, changes: u.changes })),
                ),
                ...bulkByIdsSpecs(
                  'DELETE FROM holdings WHERE id IN (SELECT value FROM json_each(?1))',
                  inv.holdingRemovals,
                ),
                ...bulkInsertSpecs(taxLotsTable, inv.lotInserts),
                ...bulkUpdateSpecs(
                  taxLotsTable,
                  inv.lotUpdates.map((u) => ({ key: { id: u.id }, changes: u.changes })),
                ),
                ...bulkByIdsSpecs(
                  'DELETE FROM tax_lots WHERE id IN (SELECT value FROM json_each(?1))',
                  inv.lotRemovals,
                ),
                // Stands as that day's close until the nightly run reads a better one.
                ...bulkInsertSpecs(pricesTable, inv.prices, 'upsert'),
              ]
            : []),
          ...bulkInsertSpecs(activitiesTable, activityInserts, 'ignore'),
          ...bulkUpdateSpecs(
            activitiesTable,
            inv.activityUpdates.map((u) => ({ key: { id: u.id }, changes: u.changes })),
          ),
        ]
      : [];
    return {
      inserts,
      activityInserts,
      specs: [
        ...txnSpecs,
        ...invSpecs,
        ...bulkInsertSpecs(
          bankReviewsTable,
          [...reviewPlan.queued.slice(0, reviewCount), ...reviewPlan.obsolete],
          'upsert',
        ),
      ],
    };
  };

  let reviewCount = Math.min(reviewPlan.queued.length, maxRows);
  let txnCount = Math.min(allInserts.length, Math.max(0, maxRows - reviewCount));
  let actCount = Math.min(allActivityInserts.length, Math.max(0, maxRows - txnCount - reviewCount));
  let plan = build(txnCount, actCount, reviewCount);
  if (opts.budget) {
    // Fit the atomic data batch first. Optional post-processing runs only with
    // its reserve available below; reserving it here can strand the final row
    // forever when inventory guards consume the remaining queries.
    const fits = () => {
      // The connection update and retry reset are both part of the successful data batch.
      const last =
        txnCount === allInserts.length &&
        actCount === allActivityInserts.length &&
        reviewCount === reviewPlan.queued.length;
      // As are the row for the record of changes and the note of who writes it.
      const need = plan.specs.length + 6 + (investmentBaseline ? 3 : last ? AFTER_SYNC_RESERVE : 0);
      return opts.budget!.allows(need);
    };
    while (!fits() && txnCount + actCount + reviewCount > 0) {
      if (actCount > 0) actCount = Math.floor(actCount / 2);
      else if (txnCount > 0) txnCount = Math.floor(txnCount / 2);
      else reviewCount = Math.floor(reviewCount / 2);
      plan = build(txnCount, actCount, reviewCount);
    }
  }
  const remaining =
    allInserts.length -
    txnCount +
    (allActivityInserts.length - actCount) +
    reviewPlan.queued.length -
    reviewCount;
  // Commit the provider's continuation only after the whole local batch
  // fits. Retain the old cursor for a partial D1 write.
  const continuation =
    (connection.connectorId === 'wazirx' || connection.connectorId === 'coinbase') &&
    result.nextCursor?.startsWith('{') === true &&
    Boolean((JSON.parse(result.nextCursor) as Record<string, unknown>)[connection.connectorId]);
  const more = remaining > 0 || continuation;

  // -- write: accounts, then the data and the connection row ---------------------------
  const after = afterSyncSuccess(connection, now, result.nextCursor, connectionAccountIds);
  const connectionSpec = bulkUpdateSpecs(connectionsTable, [
    {
      key: { id: connection.id },
      changes: more
        ? {
            ...(remaining === 0 ? { syncCursor: after.syncCursor } : {}),
            // Part of a long first sync: keep the old cursor so the next call reads the same window.
            accountIds: after.accountIds,
            lastSyncAt: now,
            status: 'syncing' as const,
            lastError: null,
            updatedAt: now,
          }
        : {
            accountIds: after.accountIds,
            syncCursor: after.syncCursor,
            lastSyncAt: after.lastSyncAt,
            lastSuccessfulSyncAt: after.lastSuccessfulSyncAt,
            status: after.status,
            lastError: after.lastError,
            updatedAt: after.updatedAt,
          },
    },
  ]);
  const invGuards = investmentBaseline ? investmentGuards(investmentBaseline) : null;
  const specs = [
    ...(invGuards ? [invGuards[0]] : []),
    historyGuard,
    ...plan.specs,
    ...connectionSpec,
    clearRetrySpec(connection.id),
    noteSpec({
      what: 'ran',
      kind: 'run',
      item: connection.id,
      title: connection.institutionName,
      detail: {
        counts: counted({
          accounts: accountPlan.inserts.length,
          added: plan.inserts.length,
          changed: txnPlan.updates.length,
          removed: removals.length,
          trades: plan.activityInserts.length,
        }),
      },
    }),
    historyRelease,
    ...(invGuards ? [advanceInvestmentRevision, invGuards[1]] : []),
  ];
  if (opts.budget && !opts.budget.allows(specs.length + 1))
    throw new Error(
      'History review/data batch exceeds this sync budget. Retry with a smaller provider window.',
    );
  try {
    await writeHistory(db, specs);
  } catch (error) {
    if (error instanceof Error && error.message.includes('investment_valid = 1'))
      throw conflict(
        'Investments changed while syncing. Retry with a fresh provider snapshot.',
        'investment_snapshot_changed',
      );
    throw error;
  }

  // -- after the last part is saved -----------------------------------------------------
  let linked = 0;
  let suggested = 0;
  if (!more && (!opts.budget || opts.budget.allows(AFTER_SYNC_RESERVE))) {
    const atm = await recordAtmWithdrawals(db, undefined, { accountIds: connectionAccountIds });
    const match = await matchTransfers(db);
    linked = match.linked + atm;
    suggested = match.suggested;
    // Two reads and up to four writes. Where they don't fit, the next sync looks again.
    if (!opts.budget || opts.budget.allows(6)) await runMoneyBackMatcher(db, match.loaded);
  }
  // Two reconciliation statements, four reads and one bulk update.
  if (!more && (!opts.budget || opts.budget.allows(7))) await matchOrders(db, now);
  return {
    accountsCreated: accountPlan.inserts.length,
    historyPolicy: {
      version: historyState.version,
      excluded: filtered.excluded,
      pendingReview:
        reviews.filter((r) => r.status === 'pending').length +
        reviewPlan.queued
          .slice(0, reviewCount)
          .filter((q) => !reviews.some((r) => r.id === q.id && r.status === 'pending')).length -
        reviewPlan.obsolete.length,
      skippedByReview: reviewPlan.skipped,
      coverage: 'unknown',
    },
    inserted: plan.inserts.length,
    updated: txnPlan.updates.length,
    removed: removals.length,
    linked,
    suggested,
    holdings:
      inv && actCount === allActivityInserts.length
        ? inv.holdingInserts.length + inv.holdingUpdates.length
        : 0,
    activities: plan.activityInserts.length + (inv?.activityUpdates.length ?? 0),
    warnings,
    remaining,
    more,
  };
}

/** Records a failed sync on the connection (status, short message) without touching its data. */
export async function markConnectionError(
  db: D1Database,
  connection: Connection,
  status: Connection['status'],
  message: string,
  now = nowIso(),
  retryAfterSeconds: number | null = null,
  investmentBaseline?: string,
  accountMappingResult?: string | null,
): Promise<void> {
  const guards = investmentBaseline ? investmentGuards(investmentBaseline) : null;
  const token = newId('mapping');
  const accountGuard =
    accountMappingResult === undefined
      ? []
      : [
          db
            .prepare(
              `INSERT INTO history_write_guard (token, valid) VALUES (?, CASE WHEN EXISTS
      (SELECT 1 FROM connections WHERE id = ? AND account_review IS NULL AND account_review_result IS ?) THEN 1 ELSE 0 END)`,
            )
            .bind(token, connection.id, accountMappingResult),
        ];
  try {
    await db.batch([
      ...accountGuard,
      ...(guards ? [toStatement(db, guards[0])] : []),
      updateStatement(
        db,
        connectionsTable,
        { id: connection.id },
        { status, lastError: message.slice(0, 200), lastSyncAt: now, updatedAt: now },
      ),
      status === 'needs_repair' || status === 'disconnected'
        ? toStatement(db, clearRetrySpec(connection.id))
        : retryStatement(db, connection.id, now, retryAfterSeconds),
      ...(guards ? [toStatement(db, guards[1])] : []),
      ...(accountGuard.length
        ? [db.prepare('DELETE FROM history_write_guard WHERE token = ?').bind(token)]
        : []),
    ]);
  } catch (error) {
    if (!(error instanceof Error && /(?:investment_)?valid = 1/.test(error.message))) throw error;
  }
}
