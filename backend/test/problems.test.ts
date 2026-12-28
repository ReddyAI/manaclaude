import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROBLEM_LIMITS,
  type Problem,
  type ProblemReport,
  type ProblemsResponse,
} from '@manaclaude/shared';
import { ProviderHttpError } from '@manaclaude/connectors';
import { RatesUnavailable } from '../src/fx/responses';
import { runNightlyStep } from '../src/nightly';
import { named, noteProblem, watched } from '../src/problems/own';
import { clearOldProblems, listProblems, saveProblem } from '../src/problems/store';
import { recordDb } from '../src/changes/record';
import { db, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Crash and error reports: the app's and the Worker's own, with nothing private in them. */

const { api: call } = client();
/** The answer, which has to have this status. */
async function api<T = unknown>(method: string, path: string, body?: unknown, status = 200) {
  const res = await call<T>(method, path, body);
  expect([path, res.status]).toEqual([path, status]);
  return res.body;
}
const logged = vi.spyOn(console, 'error');
beforeEach(async () => {
  await freshDb();
  logged.mockReset().mockImplementation(() => {});
});
const report = (patch: Partial<ProblemReport> = {}): ProblemReport => ({
  id: 'prb_00000001',
  kind: 'page',
  at: '2026-12-28T15:00:00.000Z',
  name: 'TypeError',
  message: "Cannot read property 'amount' of undefined",
  places: ['TransactionRow (index.android.bundle:1:1234567)'],
  parts: ['TransactionRow (index.android.bundle:1:99)', 'Screen'],
  page: '(tabs)/transactions',
  times: 1,
  app: { version: '0.1.0', commit: '0123456789abcdef0123456789abcdef01234567' },
  os: 'Android 16',
  steps: [
    { ago: 4.2, did: 'opened', what: '(tabs)/transactions' },
    { ago: 1.1, did: 'pressed', what: 'txn-*' },
    { ago: 0.3, did: 'asked', what: 'GET /v1/transactions/*', status: 200 },
  ],
  ...patch,
});
const list = async () => (await api<ProblemsResponse>('GET', '/v1/problems')).problems;

describe('a report of the app', () => {
  it('is kept with a number, once however often it is sent', async () => {
    const sent = report();
    expect(await api('POST', '/v1/problems', sent, 201)).toEqual({ number: 1 });
    expect(await api('POST', '/v1/problems', sent, 201)).toEqual({ number: 1 });
    await api('POST', '/v1/problems', report({ id: 'prb_00000002', kind: 'crash' }), 201);
    expect((await list()).map((p) => [p.number, p.kind, p.times])).toEqual([
      [2, 'crash', 1],
      [1, 'page', 1],
    ]);
    const { id: _id, ...rest } = sent;
    expect(await api<Problem>('GET', '/v1/problems/1')).toEqual({
      ...rest,
      number: 1,
      lastAt: sent.at,
      worker: null,
    });
    await api('GET', '/v1/problems/3', undefined, 404);
  });

  it('is no change of your books', async () => {
    await db.prepare('DELETE FROM change_log').run();
    await api('POST', '/v1/problems', report(), 201);
    expect((await api<{ changes: unknown[] }>('GET', '/v1/changes')).changes).toEqual([]);
  });

  it('is refused when anything in it could be yours, without saying what', async () => {
    const step = report().steps[0]!;
    const bad: unknown[] = [
      report({ message: 'No account called Rosa' }),
      report({ name: 'Rosa owes "40"' }),
      report({ places: ["at Rosa's (x.js:1:1)"] }),
      report({ page: 'transactions?q=Rosa' }),
      report({ os: 'Rosa’s phone' }),
      report({ kind: 'worker' }),
      report({ steps: [{ ...step, what: 'Typed Rosa' }] }),
      report({ steps: [{ ...step, what: 'pass-pin 40731962' }] }),
      report({ steps: [{ ...step, what: 'pressed "x"' }] }),
      report({ steps: Array(PROBLEM_LIMITS.steps + 1).fill(step) }),
      { ...report(), typed: 'Rosa' },
      { ...report(), steps: [{ ...step, text: 'Rosa' }] },
      null,
    ];
    for (const [i, body] of bad.entries())
      expect([i, (await call('POST', '/v1/problems', body)).body]).toEqual([
        i,
        {
          error: 'invalid_report',
          message: 'That is not a report.',
        },
      ]);
    expect(await list()).toEqual([]);
  });
});

describe("the Worker's own errors", () => {
  it('are kept by name and place, and the answer gives the number', async () => {
    const broken = client({
      now: () => {
        throw new RangeError('Rosa Diaz owes 40.12');
      },
    });
    const ask = () => broken.api('GET', '/v1/status?q=Rosa');
    expect(await ask()).toMatchObject({
      status: 500,
      body: {
        error: 'internal',
        message: "Something went wrong on the server. It's problem 1 in Status.",
        problem: 1,
      },
    });
    // The same one the same day is one row.
    await ask();
    expect(await list()).toMatchObject([
      { number: 1, kind: 'worker', name: 'RangeError', page: 'GET /v1/status', times: 2 },
    ]);
    const whole = await api<Problem>('GET', '/v1/problems/1');
    expect(whole).toMatchObject({ app: null, os: null, steps: [], message: null });
    expect(whole.places.length).toBeGreaterThan(0);
    // Neither in the log nor in the report: what the error said, or what was asked for.
    expect(logged.mock.calls[0]![0]).toBe('GET /v1/status');
    expect(JSON.stringify([whole, logged.mock.calls])).not.toMatch(/Rosa|40\.12/);
  });

  it('never bring in what an error quotes', async () => {
    const e = new Error('Rosa Diaz owes 40.12, key pbd_4f9c');
    e.name = 'Rosa owes "40"';
    const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;
    const number = await watched(testEnv, ctx, () => noteProblem(e, 'the bank syncs'));
    expect(number).toBe(1);
    expect(JSON.stringify(await db.prepare('SELECT * FROM problem_reports').all())).not.toMatch(
      /Rosa|40\.12|pbd_/,
    );
    expect(named(e)).toMatch(/^Error, at /);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Rosa|40\.12|pbd_/);
  });

  it("leave out other people's trouble, which is over by itself", async () => {
    const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;
    for (const e of [
      new RatesUnavailable('Frankfurter returned HTTP 503'),
      new ProviderHttpError('Demo Bank', 502, 'Rosa'),
      new Error('Network connection lost.'),
    ])
      expect(await watched(testEnv, ctx, () => noteProblem(e, 'a job'))).toBeNull();
    expect((await listProblems(db)).problems).toEqual([]);
    expect(JSON.stringify(logged.mock.calls)).toContain('Demo Bank answered 502');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Rosa');
  });

  it('are not written down while nothing may be saved, and that breaks nothing', async () => {
    const env = {
      ...testEnv,
      MAINTENANCE: {
        idFromName: () => 'x',
        getByName: () => ({ fetch: async () => new Response(null, { status: 503 }) }),
        get: () => ({ fetch: async () => new Response(null, { status: 503 }) }),
      } as unknown as typeof testEnv.MAINTENANCE,
    };
    const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;
    expect(await watched(env, ctx, () => noteProblem(new Error('x'), 'a job'))).toBeNull();
    // Nor outside of a request or a job.
    expect(await noteProblem(new Error('x'), 'a job')).toBeNull();
    expect((await listProblems(db)).problems).toEqual([]);
  });
});

describe('old reports', () => {
  it('go after 90 days, and the oldest of more than 500', async () => {
    const save = (same: string, at: string) =>
      saveProblem(db, { ...report(), same, at, worker: null });
    await save('old', '2026-09-28T00:00:00.000Z');
    await save('new', '2026-09-30T00:00:00.000Z');
    await clearOldProblems(db, new Date('2026-12-28T12:00:00.000Z')).run();
    expect((await listProblems(db)).problems.map((p) => p.number)).toEqual([2]);
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
         INSERT INTO problem_reports (same, at, last_at, kind, name, page, report)
         SELECT 'm' || i, at, at, kind, name, page, report FROM problem_reports, n`,
      )
      .run();
    await clearOldProblems(db, new Date('2026-12-28T12:00:00.000Z')).run();
    const left = await db
      .prepare('SELECT count(*) AS n, min(number) AS first FROM problem_reports')
      .first();
    expect(left).toEqual({ n: 500, first: 3 });
  });

  it('are cleared by the night', async () => {
    await saveProblem(db, {
      ...report(),
      same: 'old',
      at: '2026-09-01T00:00:00.000Z',
      worker: null,
    });
    const night = { ...testEnv, DB: recordDb(db, { who: 'night', request: 'n' }) };
    let at = Date.parse('2026-12-28T07:02:00.000Z');
    for (let i = 0; i < 60; i += 1, at += 300_000)
      await runNightlyStep(night, new Date(at), { now: () => new Date(at) });
    expect((await listProblems(db)).problems).toEqual([]);
  });
});
