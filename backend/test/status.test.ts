import type { WorkerStatusResponse } from '@manaclaude/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** GET /v1/status: release, night jobs and rates, read from what the Worker keeps. */

beforeEach(freshDb);

const NOW = new Date('2026-12-07T09:00:00Z');
const status = async () => {
  const res = await client({ now: () => NOW }).api<WorkerStatusResponse>('GET', '/v1/status');
  expect(res.status).toBe(200);
  return res.body;
};

describe('worker status', () => {
  it('says the release and that nothing has run on a new database', async () => {
    await db.exec('DELETE FROM fx_rates');
    await db.exec('DELETE FROM nightly_state');
    expect(await status()).toEqual({
      release: testEnv.RELEASE_COMMIT,
      now: '2026-12-07T09:00:00.000Z',
      nightly: { day: null, phase: null, running: false },
      rates: { newestDate: null, asOf: null },
      backup: null,
    });
  });

  it('reads where the night jobs are, whether one is running, and the newest rate', async () => {
    await db.exec('DELETE FROM fx_rates');
    await db
      .prepare(
        `INSERT INTO fx_rates (base, quote, rate, as_of, date, source) VALUES
         ('USD', 'INR', 84.1, '2026-12-05T16:00:00Z', '2026-12-05', 'frankfurter'),
         ('USD', 'INR', 84.3, '2026-12-06T16:00:00Z', '2026-12-06', 'frankfurter')`,
      )
      .run();
    await db
      .prepare(
        'INSERT INTO nightly_state (id, state, lease_token, lease_until) VALUES (1, ?, ?, ?)',
      )
      .bind(
        JSON.stringify({ day: '2026-12-06', phase: 'categorize', after: '' }),
        'lease-demo',
        NOW.getTime() + 60_000,
      )
      .run();
    const body = await status();
    expect(body.nightly).toEqual({ day: '2026-12-06', phase: 'categorize', running: true });
    expect(body.rates).toEqual({ newestDate: '2026-12-06', asOf: '2026-12-06T16:00:00Z' });

    await db
      .prepare('UPDATE nightly_state SET state = ?, lease_until = 0')
      .bind(JSON.stringify({ day: '2026-12-06', phase: 'done' }))
      .run();
    expect((await status()).nightly).toEqual({ day: '2026-12-06', phase: 'done', running: false });
  });

  it('needs the token', async () => {
    const res = await client().api('GET', '/v1/status', undefined, null);
    expect(res.status).toBe(401);
  });
});
