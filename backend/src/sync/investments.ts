import type { Holding, TaxLot } from '@manaclaude/shared';
import type { InvestmentSyncOutput } from '@manaclaude/connectors';
import { chunkRows, type StatementSpec } from '../db/bulk';
import { conflict } from '../util/errors';
import { newId } from '../util/ids';

// Capture before provider I/O, not after the response arrives. Any intervening
// investment write (including another empty sync) makes that response obsolete.
export async function investmentRevision(db: D1Database): Promise<string> {
  const revision = await db
    .prepare('SELECT revision FROM investment_revision WHERE id = 1')
    .first<string>('revision');
  if (!revision || !/^[a-f0-9]{64}$/.test(revision))
    throw conflict(
      'Investment concurrency state is unavailable. Restore the complete matching schema.',
      'investment_snapshot_changed',
    );
  return revision;
}

export function investmentGuards(
  revision: string,
  target?: { sql: string; params: string[] },
): [StatementSpec, StatementSpec] {
  const token = newId('investment');
  return [
    {
      sql: `INSERT INTO investment_write_guard VALUES (?, CASE WHEN
      (SELECT revision FROM investment_revision WHERE id = 1) = ? ${target ? 'AND (' + target.sql + ')' : ''} THEN 1 ELSE 0 END)`,
      params: [token, revision, ...(target?.params ?? [])],
      rows: 1,
    },
    { sql: 'DELETE FROM investment_write_guard WHERE token = ?', params: [token], rows: 1 },
  ];
}
export const advanceInvestmentRevision: StatementSpec = {
  sql: 'UPDATE investment_revision SET revision = lower(hex(randomblob(32))) WHERE id = 1',
  params: [],
  rows: 1,
};

export function archiveInvestmentChanges(
  inv: InvestmentSyncOutput,
  holdings: Holding[],
  taxLots: TaxLot[],
  connectionId: string,
  now: string,
) {
  const archive: StatementSpec[] = [];
  // Preserve every old basis row before replacing/removing it. Activities are
  // independent historical records and are never removed by snapshot absence.
  const changedLots = new Set([...inv.lotRemovals, ...inv.lotUpdates.map((u) => u.id)]);
  const archivedHoldings = new Set([
    ...inv.holdingRemovals,
    ...inv.holdingUpdates
      .filter((u) => 'costBasis' in u.changes || 'quantity' in u.changes)
      .map((u) => u.id),
    ...taxLots.filter((l) => changedLots.has(l.id)).map((l) => l.holdingId),
  ]);
  const records = [
    ...holdings
      .filter((h) => archivedHoldings.has(h.id))
      .map((h) => ({
        accountId: h.accountId,
        holdingId: h.id,
        type: 'holding',
        record: h,
      })),
    ...taxLots
      .filter((l) => changedLots.has(l.id))
      .map((l) => ({
        accountId: holdings.find((h) => h.id === l.holdingId)!.accountId,
        holdingId: l.holdingId,
        type: 'lot',
        record: l,
      })),
  ];
  // One row per archived record avoids a potentially unbounded per-holding JSON value.
  for (const chunk of chunkRows(
    records.map((r) => [
      newId('archive'),
      connectionId,
      r.accountId,
      r.holdingId,
      now,
      r.type,
      JSON.stringify(r.record),
    ]),
  ))
    archive.push({
      sql: `INSERT INTO investment_archive SELECT
        json_extract(value, '$[0]'), json_extract(value, '$[1]'),
        json_extract(value, '$[2]'), json_extract(value, '$[3]'),
        json_extract(value, '$[4]'), json_extract(value, '$[5]'),
        json_extract(value, '$[6]') FROM json_each(?)`,
      params: [chunk.json],
      rows: chunk.rows,
    });
  return archive;
}
