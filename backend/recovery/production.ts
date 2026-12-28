import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { bucketName, metadata, type BucketEntry, type bucketSchema } from './bucket.ts';
import {
  canonical,
  inspectDatabase,
  quote,
  RecoveryError,
  sha256,
  type DatabaseImage,
  type RecoveryTable,
} from './data.ts';

/**
 * Puts a backup back into the database that is in use, in three parts that can be
 * tried without Cloudflare: what the database should hold afterwards, the SQL
 * that gets it there, and whether it did.
 *
 * The SQL replaces rows, never tables: the backend that runs needs today's
 * columns. A backup from before the last releases is brought up to date first,
 * with the same migrations.
 */

/** Who may come in isn't data to turn back: an older backup would lock you out or let a removed device in. */
const SIGN_IN = ['two_step', 'two_step_codes', 'devices', 'order_import_key'];
const SIGN_IN_KEYS = ['two_step', 'two_step_new'];
/** What happened stays written down, also what happened after the backup. */
const LOGS = ['backups', 'change_log', 'change_context', 'problem_reports'];
/** Which migrations ran is about the tables, which stay as they are. */
const JOURNAL = 'd1_migrations';

export interface Restored {
  tables: RecoveryTable[];
  /** The SQL that puts these rows in the place of what is there. */
  sql: string;
}

const migration = (name: string) =>
  readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

const startsWith = (list: readonly string[], start: readonly string[]) =>
  start.length <= list.length && start.every((name, i) => name === list[i]);

function columnsOf(db: DatabaseSync, table: string) {
  return db
    .prepare(`PRAGMA table_info(${quote(table)})`)
    .all()
    .map((c) => ({ name: String(c.name), key: Number(c.pk) > 0 }));
}

const tableNames = (db: DatabaseSync) =>
  db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((t) => String(t.name))
    .sort();

const triggersOf = (db: DatabaseSync) =>
  db
    .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' ORDER BY name")
    .all()
    .map((t) => ({ name: String(t.name), sql: String(t.sql) }));

function put(db: DatabaseSync, table: RecoveryTable, verb = 'INSERT') {
  const [columns, values] = [table.columns.map(quote).join(', '), table.columns.map(() => '?')];
  const insert = db.prepare(
    `${verb} INTO ${quote(table.name)} (${columns}) VALUES (${values.join(', ')})`,
  );
  for (const row of table.rows) insert.run(...table.columns.map((c) => row[c]!));
}

/**
 * The rows the database should hold afterwards, and the SQL for it.
 *
 * `present` is what it holds now. Three things stay from that: how you sign in,
 * the logs, and a bank login's newer key, because some banks change it with every
 * sync and the old one opens nothing any more.
 */
export function planRestore(
  present: DatabaseImage,
  presentMigrations: string[],
  wanted: DatabaseImage,
  wantedMigrations: string[],
  note?: (db: DatabaseSync) => void,
): Restored {
  if (!startsWith(presentMigrations, wantedMigrations))
    throw new RecoveryError(
      'The backup is from a newer backend than the one that runs. Release main first, then restore.',
    );
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
  try {
    for (const name of wantedMigrations) db.exec(migration(name));
    // Rows go in as they were: no trigger may touch them on the way.
    const then = triggersOf(db);
    for (const { name } of then) db.exec(`DROP TRIGGER ${quote(name)}`);
    for (const name of tableNames(db)) db.exec(`DELETE FROM ${quote(name)}`);
    for (const table of wanted.tables) if (table.name !== JOURNAL) put(db, table);
    for (const { sql } of then) db.exec(sql);
    for (const name of presentMigrations.slice(wantedMigrations.length)) db.exec(migration(name));

    const triggers = triggersOf(db);
    for (const { name } of triggers) db.exec(`DROP TRIGGER ${quote(name)}`);
    const now = (name: string) => present.tables.find((t) => t.name === name);
    for (const name of SIGN_IN) {
      const table = now(name);
      if (!table) continue;
      db.exec(`DELETE FROM ${quote(name)}`);
      put(db, table);
    }
    for (const name of LOGS) {
      const table = now(name);
      if (table) put(db, table, 'INSERT OR REPLACE');
    }
    const logins = now('connection_credentials');
    if (logins) {
      db.exec(
        `DELETE FROM connection_credentials WHERE connection_id IN (${SIGN_IN_KEYS.map((k) => `'${k}'`).join(', ')})`,
      );
      const kept = db.prepare('SELECT 1 FROM connection_credentials WHERE connection_id = ?');
      const rows = logins.rows.filter(
        (r) => SIGN_IN_KEYS.includes(String(r.connection_id)) || kept.get(String(r.connection_id)),
      );
      put(db, { ...logins, rows }, 'INSERT OR REPLACE');
    }
    note?.(db);
    if (
      db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').all().length
    )
      throw new RecoveryError('The rows of the backup do not fit together.');

    const names = tableNames(db);
    const known = present.tables.map((t) => t.name).filter((name) => name !== JOURNAL);
    if (names.join() !== known.sort().join())
      throw new RecoveryError('The database in use has other tables than its migrations make.');
    const lines = ['PRAGMA defer_foreign_keys = ON;'];
    for (const { name } of triggers) lines.push(`DROP TRIGGER ${quote(name)};`);
    // Rows that point at others go first.
    for (const name of names) lines.push(`DELETE FROM ${quote(name)};`);
    const tables = names.map((name): RecoveryTable => {
      const columns = columnsOf(db, name);
      const rows = db.prepare(`SELECT * FROM ${quote(name)}`).all() as RecoveryTable['rows'];
      if (rows.some((r) => Object.values(r).some((v) => typeof v === 'string' && v.includes('\0'))))
        throw new RecoveryError('A row holds a character that can not be written as SQL.');
      lines.push(...inserts(db, name, columns));
      return {
        name,
        sql: String(present.tables.find((t) => t.name === name)!.sql),
        columns: columns.map((c) => c.name),
        rows,
      };
    });
    for (const { sql } of triggers) lines.push(`${sql};`);
    return { tables, sql: `${lines.join('\n')}\n` };
  } finally {
    db.close();
  }
}

const sorted = (rows: RecoveryTable['rows']) => rows.map((r) => canonical(r)).sort();

/** Every table of the database, read again after the restore, against what it should hold. */
export function checkRestored(planned: Restored, present: DatabaseImage, after: DatabaseImage) {
  for (const { name, rows } of planned.tables) {
    const found = after.tables.find((t) => t.name === name);
    if (!found || found.rows.length !== rows.length)
      throw new RecoveryError(`After the restore ${name} has another number of rows.`);
    if (canonical(sorted(found.rows)) !== canonical(sorted(rows)))
      throw new RecoveryError(`After the restore ${name} differs from the backup.`);
  }
  if (
    canonical(after.triggers) !== canonical(present.triggers) ||
    canonical(after.indexes) !== canonical(present.indexes)
  )
    throw new RecoveryError('After the restore the rules of the database differ.');
}

/** Cloudflare takes 100 KB for one statement. A row that is longer comes in pieces. */
const LONGEST = 60_000;

/** A piece of text as SQL writes it. */
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Pieces of at most `first` and then `rest` bytes, never through the middle of a character. */
function pieces(value: string, first: number, rest: number): string[] {
  const out = [''];
  let bytes = 0;
  for (const letter of value) {
    // A quote is written twice.
    const more = letter === "'" ? 2 : Buffer.byteLength(letter);
    if (bytes + more > (out.length === 1 ? first : rest)) {
      out.push('');
      bytes = 0;
    }
    out[out.length - 1] += letter;
    bytes += more;
  }
  return out;
}

function inserts(
  db: DatabaseSync,
  table: string,
  columns: { name: string; key: boolean }[],
): string[] {
  const list = columns.map((c) => quote(c.name)).join(', ');
  const rows = db
    // SQLite writes its own literals, so numbers and text come back exactly as they are.
    .prepare(
      `SELECT ${columns.map((c, i) => `quote(${quote(c.name)}) AS q${i}, typeof(${quote(c.name)}) AS t${i}`).join(', ')} FROM ${quote(table)} ORDER BY rowid`,
    )
    .all();
  return rows.flatMap((row) => {
    const literals = columns.map((_, i) => String(row[`q${i}`]));
    const whole = `INSERT INTO ${quote(table)} (${list}) VALUES (${literals.join(', ')});`;
    if (Buffer.byteLength(whole) <= LONGEST) return whole;
    const later: string[] = [];
    // Each long text starts short and grows by one statement a piece.
    const share = Math.floor(LONGEST / 2 / columns.length);
    const short = literals.map((literal, i) => {
      if (Buffer.byteLength(literal) <= share) return literal;
      const column = columns[i]!;
      if (row[`t${i}`] !== 'text' || column.key)
        throw new RecoveryError('A row is too long for the database to take.');
      const value = literal.slice(1, -1).replaceAll("''", "'");
      const [first, ...rest] = pieces(value, share, LONGEST / 2);
      for (const piece of rest)
        later.push(
          `UPDATE ${quote(table)} SET ${quote(column.name)} = ${quote(column.name)} || ${text(piece)} WHERE rowid = (SELECT max(rowid) FROM ${quote(table)});`,
        );
      return text(first!);
    });
    return [`INSERT INTO ${quote(table)} (${list}) VALUES (${short.join(', ')});`, ...later];
  });
}

/** A backup that was opened and checked. */
export interface Opened {
  /** The folder with its files. */
  bundle: string;
  image: DatabaseImage;
  bucket: z.infer<typeof bucketSchema>;
  migrations: string[];
  /** When it was made. */
  madeAt?: string;
}

/** The database and the files in use. */
export interface Production {
  client: {
    list(): Promise<BucketEntry[]>;
    read(key: string): Promise<Uint8Array>;
    write(entry: BucketEntry, bytes: Uint8Array): Promise<void>;
  };
  /** Runs a file of SQL, all of it or none of it. */
  execute(sqlPath: string): Promise<void>;
  /** The whole database as SQL. */
  dump(): Promise<string>;
}

/** The restore's own row in the record of changes: its rows go in without the triggers. */
export function noteRestore(db: DatabaseSync, madeAt: string | null) {
  db.prepare(
    `INSERT INTO change_log (at, who, by_name, what, kind, title, fields)
     VALUES (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'outside', 'GitHub', 'restored', 'run', ?, '{}')`,
  ).run(madeAt);
}

export const REPLACING = 'replace the rows';

/** The same file: what is in it and what is known about it. The rest differs for each copy. */
const known = ({ key, bytes, httpMetadata, customMetadata }: BucketEntry) =>
  canonical({ key, bytes, metadata: metadata({ httpMetadata } as BucketEntry), customMetadata });

/**
 * Files first: they only add to what is there, so a stop until then leaves
 * everything as it was. Then the rows in one go, and all of it read again.
 * Files that came after the backup stay. Nothing points at them any more.
 */
export async function restoreInto(
  production: Production,
  present: Opened,
  wanted: Opened,
  folder: string,
  begin: (phase: string) => Promise<void> = async () => {},
) {
  await begin('plan the restore');
  const plan = planRestore(
    present.image,
    present.migrations,
    wanted.image,
    wanted.migrations,
    (db) => noteRestore(db, wanted.madeAt ?? null),
  );
  const sql = join(folder, 'restore.sql');
  await writeFile(sql, plan.sql, { flag: 'wx', mode: 0o600 });

  await begin('put the files back');
  const there = new Map(present.bucket.map((o) => [o.key, `${o.sha256} ${known(o)}`]));
  let files = 0;
  for (const [i, object] of wanted.bucket.entries()) {
    if (there.get(object.key) === `${object.sha256} ${known(object)}`) continue;
    await production.client.write(object, await readFile(join(wanted.bundle, bucketName(i))));
    files += 1;
  }

  await begin(REPLACING);
  await production.execute(sql);

  await begin('compare with the backup');
  checkRestored(plan, present.image, inspectDatabase(await production.dump(), present.migrations));
  const now = new Map((await production.client.list()).map((o) => [o.key, known(o)]));
  for (const object of wanted.bucket) {
    if (now.get(object.key) !== known(object))
      throw new RecoveryError('After the restore a file is missing or differs.');
    if (sha256(await production.client.read(object.key)) !== object.sha256)
      throw new RecoveryError('After the restore a file differs from the backup.');
  }
  return {
    tables: plan.tables.map(({ name, rows }) => ({ name, rows: rows.length })),
    files: wanted.bucket.length,
    filesPutBack: files,
    newerFilesLeft: now.size - wanted.bucket.length,
  };
}
