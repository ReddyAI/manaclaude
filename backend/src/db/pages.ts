import { badRequest } from '../util/errors';

type Scope = 'imports' | 'alerts' | 'dismissed';
export interface PageQuery {
  cursor?: string;
  limit?: string;
}

// Keep both sort keys in the cursor. Deleting the boundary row between
// requests or inserting newer rows does not move the next page.
function boundary(cursor: string, scope: Scope): string[] {
  try {
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(cursor)) throw new Error();
    const payload: unknown = JSON.parse(
      decodeURIComponent(atob(cursor.replaceAll('-', '+').replaceAll('_', '/'))),
    );
    if (
      Array.isArray(payload) &&
      payload.length === 3 &&
      payload[0] === scope &&
      typeof payload[1] === 'string' &&
      payload[1] &&
      typeof payload[2] === 'string' &&
      payload[2]
    )
      return [payload[1], payload[2]];
  } catch {
    // Return the same client error for malformed and wrong-list cursors.
  }
  throw badRequest('Use the cursor returned by this list.', 'invalid_cursor');
}

export async function newestPage(db: D1Database, scope: Scope, query: PageQuery) {
  const max = scope === 'imports' ? 200 : 100;
  const limit = query.limit === undefined ? max : Number(query.limit);
  if (query.limit !== undefined && (!/^[1-9]\d*$/.test(query.limit) || limit > max))
    throw badRequest(`Choose a limit from 1 to ${max}.`, 'invalid_limit');
  const column = scope === 'dismissed' ? 'dismissed_at' : 'created_at';
  const base =
    scope === 'imports'
      ? `SELECT id, format, status, account_id, file_name, content_type, size,
       sha256, r2_key, rows_total, rows_added, rows_matched, rows_skipped, error, period_start,
       period_end, created_at, updated_at, committed_at FROM imports WHERE 1`
      : 'SELECT * FROM alerts WHERE dismissed_at IS ' +
        (scope === 'dismissed' ? 'NOT NULL' : 'NULL');
  const keys = query.cursor === undefined ? [] : boundary(query.cursor, scope);
  const { results } = await db
    .prepare(
      `${base} ${keys.length ? `AND (${column},id) < (?,?)` : ''}
    ORDER BY ${column} DESC,id DESC LIMIT ?`,
    )
    .bind(...keys, limit + 1)
    .all<Record<string, string | number | null>>();
  const rows = results.slice(0, limit);
  const last = rows.at(-1);
  const nextCursor =
    last && results.length > limit
      ? btoa(encodeURIComponent(JSON.stringify([scope, last[column], last.id])))
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, '')
      : null;
  return { rows, nextCursor };
}
