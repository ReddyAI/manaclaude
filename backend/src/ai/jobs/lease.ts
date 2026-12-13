import { conflict } from '../../util/errors';
import { newId, nowIso } from '../../util/ids';
import type { JobName } from './index';

// Claim one named job, not the whole AI provider. Expire abandoned claims
// after fifteen minutes. A late completion may release only its own token.
const lifetime = 15 * 60_000;
const keyPrefix = 'worker:ai-job:';
export const jobCutoff = (time: number) => nowIso(new Date(time - lifetime));

// Evaluated inside the scheduled step's own lease acquisition, without a
// separate read or an extra query on the nightly budget.
export const noManualJob = `NOT EXISTS (SELECT 1 FROM idempotency_keys
  WHERE key = '${keyPrefix}' || json_extract(nightly_state.state, '$.phase')
    AND scope = 'ai_job' AND created_at > ?)`;

export async function withJobLease<T>(
  db: D1Database,
  job: JobName,
  now: Date,
  work: () => Promise<T>,
): Promise<T> {
  const token = newId('job');
  const key = keyPrefix + job;
  const claimed = await db
    .prepare(
      `INSERT INTO idempotency_keys (key,scope,subject_id,created_at)
    SELECT ?, 'ai_job', ?, ? WHERE NOT EXISTS (
      SELECT 1 FROM nightly_state WHERE id=1 AND lease_until > ? AND json_extract(state, '$.phase') = ?)
    ON CONFLICT(key) DO UPDATE SET subject_id=excluded.subject_id,created_at=excluded.created_at
    WHERE idempotency_keys.scope='ai_job' AND idempotency_keys.created_at <= ?
    RETURNING subject_id`,
    )
    .bind(key, token, nowIso(now), now.getTime(), job, jobCutoff(now.getTime()))
    .first();
  if (!claimed)
    throw conflict(
      'This job is already running. Wait for it to finish before trying again.',
      'ai_job_in_progress',
    );
  try {
    return await work();
  } finally {
    await db
      .prepare("DELETE FROM idempotency_keys WHERE key=? AND scope='ai_job' AND subject_id=?")
      .bind(key, token)
      .run();
  }
}
