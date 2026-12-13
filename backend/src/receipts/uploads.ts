import { selectOne } from '../db/table';
import { receiptsTable } from '../db/tables';
import type { Env } from '../env';
import { badRequest, conflict } from '../util/errors';
import { newId, nowIso, sha256Hex } from '../util/ids';

export interface ReceiptUpload {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  transactionId?: string;
  idempotencyKey?: string;
}

const uploadLeaseMs = 5 * 60_000;
const hashText = (s: string) => sha256Hex(new TextEncoder().encode(s));
const ownerSql =
  "SELECT created_at FROM idempotency_keys WHERE key = ?1 AND scope = 'receipt_uploading'";

/** The key identifies an action. A different key may intentionally save the same photo. */
export async function reserveUpload(db: D1Database, input: ReceiptUpload, now: Date) {
  const key = input.idempotencyKey;
  if (key === undefined) return null;
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(key))
    throw badRequest('Invalid receipt upload key.', 'invalid_body');
  const identity = 'worker:receipt:' + (await hashText(key));
  const hash = await hashText(
    JSON.stringify([await sha256Hex(input.bytes), input.contentType, input.transactionId ?? null]),
  );
  const started = nowIso(now);
  // Reclaim a stalled attempt with its original receipt ID and object key.
  const row = await db
    .prepare(
      `INSERT INTO idempotency_keys (key,scope,subject_id,result,created_at)
    VALUES (?, 'receipt_uploading', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET created_at=excluded.created_at
      WHERE scope='receipt_uploading' AND result=excluded.result AND created_at<=?
    RETURNING subject_id`,
    )
    .bind(identity, newId('rcpt'), hash, started, nowIso(new Date(now.getTime() - uploadLeaseMs)))
    .first<{ subject_id: string }>();
  if (row)
    return {
      id: row.subject_id,
      check: { sql: ownerSql, id: identity, state: started },
      finish: db
        .prepare("UPDATE idempotency_keys SET scope='receipt_uploaded' WHERE key=?")
        .bind(identity),
    };
  const saved = await db
    .prepare('SELECT scope,subject_id,result FROM idempotency_keys WHERE key=?')
    .bind(identity)
    .first<{ scope: string; subject_id: string; result: string }>();
  if (!saved) throw conflict('Retry this upload with the same key.', 'receipt_upload_in_progress');
  if (saved.result !== hash)
    throw conflict(
      'This key was already used for a different receipt or purchase.',
      'idempotency_conflict',
    );
  if (saved.scope !== 'receipt_uploaded')
    throw conflict(
      'This receipt is still uploading. Retry with the same key.',
      'receipt_upload_in_progress',
    );
  const receipt = await selectOne(db, receiptsTable, 'id = ?', [saved.subject_id]);
  if (!receipt) throw conflict('This receipt was deleted.', 'receipt_missing');
  return { receipt };
}

export async function releaseUpload(
  env: Env,
  check: { id: string; state: string },
  r2Key: string,
  now: Date,
) {
  // A lost database acknowledgement may mean the batch committed. Only the
  // current, uncommitted owner may remove the image and release a failed claim.
  const refreshed = nowIso(now);
  const row = await env.DB.prepare(
    `UPDATE idempotency_keys SET created_at=?
    WHERE key=? AND scope='receipt_uploading' AND created_at=? RETURNING key`,
  )
    .bind(refreshed, check.id, check.state)
    .first();
  if (!row) return;
  await env.FILES.delete(r2Key);
  await env.DB.prepare(
    "DELETE FROM idempotency_keys WHERE key=? AND scope='receipt_uploading' AND created_at=?",
  )
    .bind(check.id, refreshed)
    .run();
}
