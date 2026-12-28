import { addDays, formatShortDate, type LocalDate } from '@manaclaude/shared';
import { newId } from '../util/ids';

/** A backup runs every Sunday, so this leaves room for one that failed and was started again. */
export const DAYS_WITHOUT_BACKUP = 10;

export interface Backup {
  at: string;
  /** The run on GitHub that holds the file. */
  run: string | null;
}

export async function recordBackup(db: D1Database, at: string, run: string | null): Promise<void> {
  await db.batch([
    db
      .prepare('INSERT OR REPLACE INTO backups (made_at, run) VALUES (?, ?)')
      .bind(new Date(at).toISOString(), run),
    // The next backup that is late asks again.
    db.prepare("DELETE FROM alerts WHERE type = 'backup'"),
  ]);
}

export async function lastBackup(db: D1Database): Promise<Backup | null> {
  return db
    .prepare('SELECT made_at AS at, run FROM backups ORDER BY made_at DESC LIMIT 1')
    .first<Backup>();
}

/**
 * One alert when the newest backup is too old. It stays away once it is
 * dismissed, until there is a backup again. Without any backup there is nothing
 * to be late: this Worker was then not released by the workflow that makes them.
 */
export async function lateBackup(db: D1Database, today: LocalDate): Promise<D1PreparedStatement[]> {
  const last = await lastBackup(db);
  const day = last?.at.slice(0, 10);
  if (!day || day > addDays(today, -DAYS_WITHOUT_BACKUP)) return [];
  return [
    db
      .prepare(
        `INSERT INTO alerts (id, type, transaction_id, recurring_id, message, amount, currency, created_at)
         SELECT ?, 'backup', NULL, NULL, ?, NULL, NULL, ?
         WHERE NOT EXISTS (SELECT 1 FROM alerts WHERE type = 'backup')`,
      )
      .bind(
        newId('alr'),
        `Your data was last backed up on ${formatShortDate(day, today)}. It should happen every Sunday. On GitHub open Actions, then "Back up production (encrypted)": see why the last run stopped, or press Run workflow.`,
        `${today}T06:30:00.000Z`,
      ),
  ];
}
