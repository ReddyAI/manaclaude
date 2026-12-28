import {
  type ChangeDetail,
  type ChangeKind,
  type ChangeWhat,
  type ChangeWho,
  type Id,
} from '@manaclaude/shared';
import type { StatementSpec } from '../db/bulk';
import { CONTEXT, NOW } from './recorded';

/**
 * Who changes the books, for the record of changes. Triggers in the database write
 * the record (changes/recorded.ts). A trigger can't know who asked, so recordDb()
 * puts one statement in front of every write, in the same batch, that notes it.
 *
 * What the triggers write counts in D1's meta.changes too. To know how many rows a write
 * itself changed, let it return them (RETURNING id).
 */

/** Which changes get no row of their own. */
type Skip = 'added' | 'changed' | 'deleted';

export interface Actor {
  /** Ties together all that one action did. */
  request: string;
  who: ChangeWho;
  /** The connected app's name. */
  name?: string | null;
  /** The id of the device; its name is looked up when it writes. */
  device?: string | null;
  detail?: ChangeDetail | null;
  skip?: readonly Skip[];
}

/** New entries of a sync, an import or a night's jobs are counted, not listed. */
export const NOT_NEW: readonly Skip[] = ['added'];

const ACTOR = Symbol('passbook.actor');
const REAL = Symbol('passbook.realStatement');

type WithActor = D1Database & { [ACTOR]?: Actor };
type Wrapped = D1PreparedStatement & { [REAL]?: { stmt: D1PreparedStatement; writes: boolean } };

/** The app's own housekeeping: no trigger is on these tables, so nobody asks who wrote them. */
export const UNRECORDED = /^(?:fx_|nightly_)|^(?:ai_usage|prices|devices|backups|problem_reports)$/;

/** True for SQL that changes rows which may end up in the record. */
export function isWrite(sql: string): boolean {
  const table =
    /^\s*(?:(?:INSERT|REPLACE)\s+(?:OR\s+\w+\s+)?INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+"?(\w+)/i.exec(
      sql,
    )?.[1];
  if (table) return !UNRECORDED.test(table);
  return /^\s*WITH\b[\s\S]*\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM)\b/i.test(sql);
}

function noteWho(db: D1Database, actor: Actor): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO change_context (id, at, request, who, by_name, skip, detail, about)
       VALUES (1, ${NOW}, ?1, ?2, coalesce(?3, (SELECT name FROM devices WHERE id = ?4)), ?5, ?6, NULL)
       ON CONFLICT (id) DO UPDATE SET at = excluded.at, request = excluded.request,
         who = excluded.who, by_name = excluded.by_name, skip = excluded.skip,
         detail = excluded.detail, about = NULL`,
    )
    .bind(
      actor.request,
      actor.who,
      actor.name ?? null,
      actor.device ?? null,
      (actor.skip ?? []).join(' '),
      actor.detail ? JSON.stringify(actor.detail) : null,
    );
}

/** The database for one invocation of the Worker. What `actor` says can change on the way. */
export function recordDb(inner: D1Database, actor: Actor): D1Database {
  const wrap = (stmt: D1PreparedStatement, writes: boolean): D1PreparedStatement => {
    const proxy: Wrapped = new Proxy(stmt, {
      get(target, prop) {
        if (prop === REAL) return { stmt: target, writes };
        if (prop === 'bind') return (...values: unknown[]) => wrap(target.bind(...values), writes);
        if (writes && (prop === 'run' || prop === 'all' || prop === 'first')) {
          return async (field?: string) => {
            const result = (
              await inner.batch<Record<string, unknown>>([noteWho(inner, actor), target])
            )[1]!;
            if (prop !== 'first') return result;
            const row = result.results[0] ?? null;
            return field === undefined ? row : (row?.[field] ?? null);
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return proxy;
  };
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === ACTOR) return actor;
      if (prop === 'prepare') return (sql: string) => wrap(target.prepare(sql), isWrite(sql));
      if (prop === 'batch') {
        return async (statements: Wrapped[]) => {
          const real = statements.map((s) => s[REAL] ?? { stmt: s, writes: true });
          const list = real.map((r) => r.stmt);
          if (!real.some((r) => r.writes)) return target.batch(list);
          return (await target.batch([noteWho(target, actor), ...list])).slice(1);
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Who this database writes for; undefined when nobody was noted (tests, scripts). */
export const actorOf = (db: D1Database): Actor | undefined => (db as WithActor)[ACTOR];

/** Does some work in another name, such as a sync's, and hands the database back as it was. */
export async function actingAs<T>(
  db: D1Database,
  as: Partial<Actor>,
  work: () => Promise<T>,
): Promise<T> {
  const actor = actorOf(db);
  if (!actor) return work();
  const before = { ...actor };
  Object.assign(actor, as);
  try {
    return await work();
  } finally {
    for (const key of Object.keys(actor)) delete (actor as unknown as Record<string, unknown>)[key];
    Object.assign(actor, before);
  }
}

/** Why the AI chose what it did, by entry. Goes in front of the changes, in the same batch. */
export function explain(
  db: D1Database,
  why: ReadonlyMap<Id, Pick<ChangeDetail, 'model' | 'confidence' | 'reason'>>,
): D1PreparedStatement {
  return db
    .prepare('UPDATE change_context SET about = ? WHERE id = 1')
    .bind(JSON.stringify(Object.fromEntries(why)));
}

/** A run's counts without the zeros. */
export const counted = (counts: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));

export interface Note {
  what: ChangeWhat;
  kind: ChangeKind;
  item?: Id | null;
  title?: string | null;
  detail?: ChangeDetail | null;
}

/** A row for what no single entry shows: a whole sync, a sign-in. Part of a batch, like any write. */
export function noteSpec(note: Note): StatementSpec {
  return {
    sql: `INSERT INTO change_log (at, request, who, by_name, what, kind, item, title, fields, detail)
      SELECT ${NOW}, c.request, coalesce(c.who, 'outside'), c.by_name, ?, ?, ?, ?, '{}',
        nullif(json_patch(coalesce(c.detail, '{}'), ?), '{}')
      FROM ${CONTEXT}`,
    params: [
      note.what,
      note.kind,
      note.item ?? null,
      note.title ?? null,
      JSON.stringify(note.detail ?? {}),
    ],
    rows: 1,
  };
}

export function noteStatement(db: D1Database, note: Note): D1PreparedStatement {
  const { sql, params } = noteSpec(note);
  return db.prepare(sql).bind(...params);
}
