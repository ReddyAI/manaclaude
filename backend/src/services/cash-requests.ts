import { z } from 'zod';
import { conflict } from '../util/errors';
import { versionOf } from './account-writes';

export const cashRequestKey = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

/** The key and its subject commit together. A replay reads current state, never a stale balance. */
export async function cashRequest<T extends { id: string }>(
  db: D1Database,
  scope: 'account' | 'entry',
  key: string | undefined,
  details: object,
  lookup: (id: string) => Promise<T | null>,
  create: (record: (id: string) => D1PreparedStatement[]) => Promise<T>,
) {
  if (key === undefined) return { value: await create(() => []), replayed: false };
  const hash = await versionOf(JSON.stringify(details));
  async function replay() {
    const saved = await db
      .prepare(
        'SELECT request_hash, subject_id FROM cash_requests WHERE scope = ? AND request_key = ?',
      )
      .bind(scope, key)
      .first<{ request_hash: string; subject_id: string }>();
    if (!saved) return null;
    if (saved.request_hash !== hash)
      throw conflict(
        'This key was already used for different cash details.',
        'idempotency_conflict',
      );
    const value = await lookup(saved.subject_id);
    if (!value) throw conflict('The original cash record was deleted.', 'cash_record_missing');
    return { value, replayed: true };
  }

  const saved = await replay();
  if (saved) return saved;
  try {
    const value = await create((id) => [
      db
        .prepare(
          'INSERT INTO cash_requests (scope, request_key, request_hash, subject_id) VALUES (?, ?, ?, ?)',
        )
        .bind(scope, key, hash, id),
    ]);
    return { value, replayed: false };
  } catch (err) {
    // Another request may have committed while we were selecting the wallet.
    const winner = await replay();
    if (winner) return winner;
    throw err;
  }
}
