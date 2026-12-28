import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { inspectDatabase, quote, type DatabaseImage } from '../data.ts';
import { checkRestored, noteRestore, planRestore } from '../production.ts';

/** Which rows stand after a restore, and the SQL for it, on databases made here. */

const folder = new URL('../../migrations/', import.meta.url);
const MIGRATIONS = readdirSync(folder)
  .filter((n) => n.endsWith('.sql'))
  .sort();
const AT = '2026-12-20T09:00:00.000Z';

function database(migrations = MIGRATIONS) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
  for (const name of migrations) {
    db.exec(readFileSync(new URL(name, folder), 'utf8'));
    db.prepare('INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)').run(name, AT);
  }
  return db;
}

/** The export Cloudflare makes, as far as these tables need it. */
function dump(db: DatabaseSync) {
  const schema = db
    .prepare(
      "SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
    )
    .all() as { type: string; name: string; sql: string }[];
  const of = (type: string) => schema.filter((s) => s.type === type);
  const lines = ['PRAGMA defer_foreign_keys = ON;', ...of('table').map((t) => `${t.sql};`)];
  for (const { name } of of('table')) {
    const columns = db
      .prepare(`PRAGMA table_info(${quote(name)})`)
      .all()
      .map((c) => String(c.name));
    for (const row of db
      .prepare(
        `SELECT ${columns.map((c) => `quote(${quote(c)}) AS ${quote(c)}`).join(', ')} FROM ${quote(name)}`,
      )
      .all())
      lines.push(
        `INSERT INTO ${quote(name)} (${columns.map(quote).join(', ')}) VALUES (${columns.map((c) => String(row[c])).join(', ')});`,
      );
  }
  return [...lines, ...[...of('index'), ...of('trigger')].map((s) => `${s.sql};`)].join('\n');
}
const look = (db: DatabaseSync, migrations = MIGRATIONS): DatabaseImage =>
  inspectDatabase(dump(db), migrations);

const account = (db: DatabaseSync, id: string, name: string) =>
  db
    .prepare(
      "INSERT INTO accounts (id, name, type, currency, balance_as_of, created_at, updated_at) VALUES (?, ?, 'checking', 'USD', ?, ?, ?)",
    )
    .run(id, name, AT, AT, AT);
const login = (db: DatabaseSync, id: string, ciphertext: string) =>
  db
    .prepare('INSERT INTO connection_credentials VALUES (?, ?, ?, ?)')
    .run(id, 'invented-iv', ciphertext, AT);
const all = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((r) => Object.values(r));

/** Plans it, runs its SQL on what is there now, and compares everything. */
function restore(now: DatabaseSync, then: DatabaseSync, thenMigrations = MIGRATIONS) {
  const present = look(now);
  const plan = planRestore(present, MIGRATIONS, look(then, thenMigrations), thenMigrations);
  now.exec(`BEGIN; ${plan.sql} COMMIT;`);
  checkRestored(plan, present, look(now));
  return plan;
}

describe('what a restore puts back', () => {
  it('takes the rows of the backup, with every number and letter as it was', () => {
    const [now, then] = [database(), database()];
    account(then, 'acc_1', "Rosa's jar;\n-- not a comment 🫙");
    then
      .prepare(
        'INSERT INTO fx_rates (base, quote, rate, as_of, date, source) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('USD', 'INR', 84.123456789012, AT, '2026-12-20', 'invented');
    account(now, 'acc_1', 'Changed');
    account(now, 'acc_2', 'Added since');
    const revision = all(then, 'SELECT revision FROM history_revision');
    restore(now, then);
    expect(all(now, 'SELECT id, name FROM accounts')).toEqual([
      ['acc_1', "Rosa's jar;\n-- not a comment 🫙"],
    ]);
    expect(all(now, 'SELECT rate FROM fx_rates')).toEqual([[84.123456789012]]);
    // No trigger ran on the way.
    expect(all(now, 'SELECT revision FROM history_revision')).toEqual(revision);
  });

  it('writes a row that is too long for one statement in pieces', () => {
    const [now, then] = [database(), database()];
    const long = `{"text":"${"it's 🫙 ".repeat(30_000)}"}`;
    then.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('invented', long);
    then.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('next', '1');
    const { sql } = restore(now, then);
    expect(all(now, 'SELECT value FROM settings ORDER BY key')).toEqual([[long], ['1']]);
    const statements = sql.split(/;\n/);
    expect(statements.length).toBeGreaterThan(5);
    expect(Math.max(...statements.map((s) => Buffer.byteLength(s)))).toBeLessThan(100_000);
  });

  it('keeps how you sign in now, and the newer key of a bank login', () => {
    const [now, then] = [database(), database()];
    // Then: two-step sign-in with a phone that is lost by now, and an old key of the bank.
    then.exec(`INSERT INTO two_step VALUES (1, '${AT}', 5, 0, NULL)`);
    then.exec("INSERT INTO two_step_codes VALUES ('old-code', NULL)");
    then.exec(
      `INSERT INTO devices VALUES ('dev_lost', 'old-hash', 'Lost phone', '${AT}', '${AT}')`,
    );
    then.exec(`INSERT INTO order_import_key VALUES (1, 'old-key', '${AT}', NULL)`);
    for (const id of ['two_step', 'con_both', 'con_then']) login(then, id, `${id} then`);
    // Now: another authenticator app, one more login, one removed.
    now.exec(`INSERT INTO two_step VALUES (1, '${AT}', 9, 1, NULL)`);
    now.exec("INSERT INTO two_step_codes VALUES ('new-code', NULL)");
    now.exec(`INSERT INTO devices VALUES ('dev_new', 'new-hash', 'New phone', '${AT}', '${AT}')`);
    for (const id of ['two_step', 'con_both', 'con_now']) login(now, id, `${id} now`);
    restore(now, then);
    expect(all(now, 'SELECT last_step, tries FROM two_step')).toEqual([[9, 1]]);
    expect(all(now, 'SELECT code_hash FROM two_step_codes')).toEqual([['new-code']]);
    expect(all(now, 'SELECT id FROM devices')).toEqual([['dev_new']]);
    expect(all(now, 'SELECT * FROM order_import_key')).toEqual([]);
    expect(all(now, 'SELECT ciphertext FROM connection_credentials ORDER BY 1')).toEqual([
      ['con_both now'],
      ['con_then then'],
      ['two_step now'],
    ]);
  });

  it('leaves two-step sign-in off when it is off now', () => {
    const [now, then] = [database(), database()];
    then.exec(`INSERT INTO two_step VALUES (1, '${AT}', 5, 0, NULL)`);
    login(then, 'two_step', 'then');
    restore(now, then);
    expect(all(now, 'SELECT * FROM two_step')).toEqual([]);
    expect(all(now, 'SELECT * FROM connection_credentials')).toEqual([]);
  });

  it('knows the backups made since', () => {
    const [now, then] = [database(), database()];
    then.exec("INSERT INTO backups VALUES ('2026-12-13T09:23:00.000Z', '1')");
    now.exec("INSERT INTO backups VALUES ('2026-12-20T09:23:00.000Z', '2')");
    restore(now, then);
    expect(all(now, 'SELECT run FROM backups ORDER BY 1')).toEqual([['1'], ['2']]);
  });

  it('keeps the record of changes, and writes the restore down in it', () => {
    const [now, then] = [database(), database()];
    account(then, 'acc_1', 'First');
    // The same up to the backup, and one change more.
    account(now, 'acc_1', 'First');
    now.exec("UPDATE accounts SET name = 'Second'");
    const present = look(now);
    const plan = planRestore(present, MIGRATIONS, look(then), MIGRATIONS, (db) =>
      noteRestore(db, AT),
    );
    now.exec(`BEGIN; ${plan.sql} COMMIT;`);
    checkRestored(plan, present, look(now));
    expect(all(now, 'SELECT name FROM accounts')).toEqual([['First']]);
    expect(all(now, 'SELECT what, kind, title FROM change_log ORDER BY id')).toEqual([
      ['added', 'account', 'First'],
      ['changed', 'account', 'Second'],
      ['restored', 'run', AT],
    ]);
  });

  it('brings a backup from before the last releases up to date', () => {
    const older = MIGRATIONS.filter((n) => n < '0027');
    const [now, then] = [database(), database(older)];
    account(then, 'acc_1', 'From the older backend');
    then
      .prepare(
        "INSERT INTO passes (id, kind, name, currency, starting_balance, entries, code_format, archived, created_at, updated_at) VALUES ('pass_1', 'gift_card', 'Card', 'USD', 5000, '[]', 'none', 0, ?, ?)",
      )
      .run(AT, AT);
    restore(now, then, older);
    expect(all(now, 'SELECT name FROM accounts')).toEqual([['From the older backend']]);
    expect(all(now, 'SELECT id, sealed_pin FROM passes')).toEqual([['pass_1', null]]);
    expect(all(now, 'SELECT count(*) FROM d1_migrations')).toEqual([[MIGRATIONS.length]]);
  });

  it('refuses a backup of a newer backend', () => {
    const older = MIGRATIONS.slice(0, -1);
    const [now, then] = [database(older), database()];
    expect(() => planRestore(look(now, older), older, look(then), MIGRATIONS)).toThrow(
      /newer backend/,
    );
  });

  it('notices a row that is not what it should be afterwards', () => {
    const [now, then] = [database(), database()];
    account(then, 'acc_1', 'Right');
    const present = look(now);
    const plan = planRestore(present, MIGRATIONS, look(then), MIGRATIONS);
    now.exec(`BEGIN; ${plan.sql} COMMIT;`);
    now.exec("UPDATE accounts SET name = 'Wrong'");
    expect(() => checkRestored(plan, present, look(now))).toThrow('accounts differs');
    now.exec('DELETE FROM accounts');
    expect(() => checkRestored(plan, present, look(now))).toThrow('another number of rows');
  });
});
