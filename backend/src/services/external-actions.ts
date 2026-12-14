import { z } from 'zod';
import { conflict } from '../util/errors';
import { nowIso, sha256Hex } from '../util/ids';

export const actionKey = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,200}$/)
  .optional();
const digest = (value: string) => sha256Hex(new TextEncoder().encode(value));

/**
 * An upstream POST may succeed even when its response never arrives. Never
 * automatically reissue it on a timeout. Store only a non-secret target
 * fingerprint and the resulting public identifier, never credentials or MFA.
 */
export async function reserveAction(
  db: D1Database,
  action: 'sophtron_start' | 'sophtron_answer' | 'mcp_register' | 'trade_republic_start',
  key: string | undefined,
  target: readonly unknown[],
  now: Date,
) {
  if (!key) return null;
  const id = 'worker:' + action + ':' + (await digest(key));
  const hash = await digest(JSON.stringify(target));
  const claimed = await db
    .prepare(
      'INSERT OR IGNORE INTO idempotency_keys (key,scope,result,created_at) VALUES (?,?,?,?) RETURNING key',
    )
    .bind(id, action, hash, nowIso(now))
    .first();
  if (claimed)
    return {
      complete: (subject: string) =>
        db
          .prepare('UPDATE idempotency_keys SET subject_id=? WHERE key=? AND subject_id IS NULL')
          .bind(subject, id),
    };
  const saved = await db
    .prepare('SELECT subject_id,result,created_at FROM idempotency_keys WHERE key=?')
    .bind(id)
    .first<{ subject_id: string | null; result: string; created_at: string }>();
  if (!saved || saved.result !== hash)
    throw conflict('This key belongs to a different request.', 'idempotency_conflict');
  if (saved.subject_id) return { replay: saved.subject_id };
  if (now.getTime() - Date.parse(saved.created_at) >= 120_000)
    throw conflict(
      'The result could not be confirmed. Check the current status before starting a new attempt.',
      'action_unconfirmed',
    );
  throw conflict(
    'This request is in progress. Check again with the same key.',
    'action_in_progress',
  );
}
