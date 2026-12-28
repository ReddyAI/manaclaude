import type { WorkerStatusResponse } from '@manaclaude/shared';
import type { Env } from '../env';
import { nowIso } from '../util/ids';
import { lastBackup } from './backups';

/**
 * GET /v1/status: the commit the Worker runs and how its scheduled work is
 * going, read from what the Worker already keeps (no table of its own).
 * The night jobs keep their place in nightly_state; rates are in fx_rates.
 */
export async function workerStatus(
  env: Env,
  now: Date = new Date(),
): Promise<WorkerStatusResponse> {
  const [backup, nightly, rates] = await Promise.all([
    lastBackup(env.DB),
    env.DB.prepare('SELECT state, lease_until FROM nightly_state WHERE id = 1').first<{
      state: string;
      lease_until: number;
    }>(),
    env.DB.prepare('SELECT max(date) AS newest, max(as_of) AS as_of FROM fx_rates').first<{
      newest: string | null;
      as_of: string | null;
    }>(),
  ]);
  let day: string | null = null;
  let phase: string | null = null;
  if (nightly) {
    try {
      const state = JSON.parse(nightly.state) as { day?: unknown; phase?: unknown };
      day = typeof state.day === 'string' ? state.day : null;
      phase = typeof state.phase === 'string' ? state.phase : null;
    } catch {
      // An unreadable state reads as "not run yet"; the next step rewrites it.
    }
  }
  return {
    release: env.RELEASE_COMMIT || null,
    now: nowIso(now),
    nightly: { day, phase, running: (nightly?.lease_until ?? 0) > now.getTime() },
    rates: { newestDate: rates?.newest ?? null, asOf: rates?.as_of ?? null },
    backup,
  };
}
