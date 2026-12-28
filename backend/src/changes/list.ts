import {
  CHANGE_DAYS,
  parseMoneyInput,
  type Change,
  type ChangeDetail,
  type ChangeKind,
  type ChangesResponse,
  type ChangeWhat,
  type ChangeWho,
  type Id,
} from '@manaclaude/shared';
import { nowIso } from '../util/ids';
import { CONTEXT, fieldValue, NOW } from './recorded';

interface Row {
  id: number;
  at: string;
  request: string | null;
  who: string;
  by_name: string | null;
  what: string;
  kind: string;
  item: string | null;
  title: string | null;
  fields: string;
  detail: string | null;
}

const PAGE = 100;

function toChange(row: Row): Change {
  const fields = JSON.parse(row.fields) as Record<string, [unknown, unknown]>;
  return {
    id: row.id,
    at: row.at,
    request: row.request,
    who: row.who as ChangeWho,
    byName: row.by_name,
    what: row.what as ChangeWhat,
    kind: row.kind as ChangeKind,
    item: row.item,
    title: row.title,
    fields: Object.fromEntries(
      Object.entries(fields).map(([field, [was, now]]) => [
        field,
        [fieldValue(row.kind, field, was), fieldValue(row.kind, field, now)],
      ]),
    ),
    detail: row.detail === null ? null : (JSON.parse(row.detail) as ChangeDetail),
  };
}

export interface ChangesQuery {
  before?: number;
  who?: string;
  /** One kind or more. */
  kinds?: readonly string[];
  item?: Id;
  q?: string;
  limit?: number;
}

/** "−$1,512.50" as 151250. null for text that is no amount, or has a word in it. */
const amountIn = (q: string): number | null =>
  /\p{L}/u.test(q) ? null : parseMoneyInput(q.replace(/^[^\d.]+/, ''), 'USD');

export async function listChanges(
  db: D1Database,
  { before, who, kinds, item, q, limit = PAGE }: ChangesQuery,
): Promise<ChangesResponse> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const add = (sql: string, value: string | number) => {
    params.push(value);
    where.push(sql.replaceAll('?', `?${params.length}`));
  };
  if (before !== undefined) add('id < ?', before);
  if (who) add('who = ?', who);
  if (kinds?.length) add('kind IN (SELECT value FROM json_each(?))', JSON.stringify(kinds));
  if (item) add('item = ?', item);
  if (q?.trim()) {
    // Not LIKE: D1 takes no pattern over 50 bytes.
    const found = ['title', 'by_name', 'fields', 'detail'].map(
      (c) => `instr(lower(${c}), lower(?)) > 0`,
    );
    const amount = amountIn(q);
    // It stands in the fields as [was,now], in cents or paise, and money out is negative.
    if (amount)
      for (const n of [amount, -amount])
        found.push(`instr(fields, '[${n},') > 0`, `instr(fields, ',${n}]') > 0`);
    add(`(${found.join(' OR ')})`, q.trim());
  }
  const { results } = await db
    .prepare(
      `SELECT * FROM change_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY id DESC LIMIT ${Math.min(PAGE, limit) + 1}`,
    )
    .bind(...params)
    .all<Row>();
  const page = results.slice(0, Math.min(PAGE, limit));
  return {
    changes: page.map(toChange),
    next: results.length > page.length ? page.at(-1)!.id : null,
  };
}

/** Rows looked at in one step of the night. */
const CLEAR_STEP = 500;

/**
 * Takes away what is older than half a year. The oldest rows have the lowest numbers,
 * so a step reads no more than it may delete.
 */
export function clearOldChanges(db: D1Database, now: Date): D1PreparedStatement {
  const until = nowIso(new Date(now.getTime() - CHANGE_DAYS * 86_400_000));
  return db
    .prepare(
      `DELETE FROM change_log WHERE id IN (
         SELECT id FROM (SELECT id, at FROM change_log ORDER BY id LIMIT ${CLEAR_STEP}) WHERE at < ?)`,
    )
    .bind(until);
}

export async function hasOldChanges(db: D1Database, now: Date): Promise<boolean> {
  const oldest = await db
    .prepare('SELECT at FROM change_log ORDER BY id LIMIT 1')
    .first<string>('at');
  return oldest !== null && oldest < nowIso(new Date(now.getTime() - CHANGE_DAYS * 86_400_000));
}

/** The row for a whole night, with how many entries of each kind its steps changed. */
export function noteNight(db: D1Database, bills: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO change_log (at, request, who, what, kind, fields, detail)
       SELECT ${NOW}, c.request, coalesce(c.who, 'outside'), 'ran', 'run', '{}',
         json_object('counts', json_patch(
           (SELECT json_group_object(kind, n) FROM (SELECT kind, count(*) AS n FROM change_log
             WHERE request = c.request AND kind != 'run' GROUP BY kind)),
           ?))
       FROM ${CONTEXT}`,
    )
    .bind(JSON.stringify(bills > 0 ? { newBills: bills } : {}));
}
