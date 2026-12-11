import type { Env } from '../env';
import { conflict, notFound } from '../util/errors';

export const commitLeaseCutoff = (now: Date) => new Date(now.getTime() - 5 * 60_000).toISOString();

const PAGE_SIZE = 8;
const noTransactions = 'NOT EXISTS (SELECT 1 FROM transactions t WHERE t.import_id = imports.id)';
type DeletedFile = { import_id: string; r2_key: string; shared: number };

async function removeQueuedFiles(env: Env, importId?: string): Promise<void> {
  const queue = env.DB.prepare(
    `SELECT d.import_id, d.r2_key, EXISTS(SELECT 1 FROM imports i WHERE i.r2_key = d.r2_key) AS shared
     FROM import_file_deletions d ${importId === undefined ? '' : 'WHERE d.import_id = ?'}
     ORDER BY d.rowid LIMIT ?`,
  );
  const { results } = await queue
    .bind(...(importId === undefined ? [] : [importId]), PAGE_SIZE)
    .all<DeletedFile>();
  if (!results.length) return;
  const keys = [...new Set(results.filter((row) => !row.shared).map((row) => row.r2_key))];
  if (keys.length) await env.FILES.delete(keys);
  await env.DB.prepare(
    'DELETE FROM import_file_deletions WHERE import_id IN (SELECT value FROM json_each(?))',
  )
    .bind(JSON.stringify(results.map((row) => row.import_id)))
    .run();
}

export async function removeImportFile(
  env: Env,
  id: string,
  action: 'discard' | 'delete',
  now = new Date(),
): Promise<void> {
  const allowed =
    action === 'delete'
      ? "status NOT IN ('committed', 'committing')"
      : "committed_at IS NULL AND (status IN ('preview', 'needs_mapping', 'discarded', 'failed') OR (status = 'committing' AND updated_at < ?))";
  const deleted = await env.DB.prepare(
    `DELETE FROM imports WHERE id = ? AND ${allowed} AND ${noTransactions}`,
  )
    .bind(id, ...(action === 'discard' ? [commitLeaseCutoff(now)] : []))
    .run();
  if (!deleted.meta.changes) {
    const exists = await env.DB.prepare('SELECT 1 FROM imports WHERE id = ?').bind(id).first();
    if (exists)
      throw conflict(
        'This import is being saved or has saved history. Undo a saved import before deleting its file.',
        'import_in_use',
      );
    if (
      action === 'delete' &&
      !(await env.DB.prepare('SELECT 1 FROM import_file_deletions WHERE import_id = ?')
        .bind(id)
        .first())
    )
      throw notFound('This file is no longer stored.');
  }
  await removeQueuedFiles(env, id);
}

/** One bounded page per spare nightly tick. Each deleted row queues its own original. */
export async function cleanImportPreviews(env: Env, now: Date): Promise<void> {
  await env.DB.prepare(
    `DELETE FROM imports WHERE id IN (
    SELECT id FROM imports WHERE committed_at IS NULL AND status = 'discarded' AND ${noTransactions}
    UNION ALL
    SELECT id FROM imports WHERE committed_at IS NULL AND preview_expires_at <= ? AND
      (status IN ('preview', 'needs_mapping') OR (status = 'committing' AND updated_at < ?)) AND ${noTransactions}
    LIMIT ?
  )`,
  )
    .bind(now.toISOString(), commitLeaseCutoff(now), PAGE_SIZE)
    .run();
  await removeQueuedFiles(env);
}
