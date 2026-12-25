import type { WorkerStatusResponse } from '@manaclaude/shared';
import { checkUpdates } from '../updates';
import { connectionsLine, nightlyLine, ratesLine } from '../statusText';

/** Update notices against stand-in GitHub answers, and the status lines. Invented commits only. */

const APP = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const WORKER = 'c'.repeat(40);
const API = 'https://api.github.com/repos/ReddyAI/manaclaude';
const RUNS = `${API}/actions/workflows/android.yml/runs?branch=main&event=push&status=success&per_page=1`;

type Reply = { status?: number; body?: unknown } | 'offline';
function github(routes: Record<string, Reply>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = routes[url];
    if (r === 'offline') throw new TypeError('Network request failed');
    if (!r) return new Response('{"message":"Not Found"}', { status: 404 });
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  };
  return { fetchFn, calls };
}
const run = (sha: string) => ({
  body: {
    workflow_runs: [
      {
        head_sha: sha,
        html_url: 'https://github.com/demo/run/1',
        created_at: '2026-12-06T10:00:00Z',
      },
    ],
  },
});
const compare = (status: string, ahead_by: number) => ({
  body: { status, ahead_by, html_url: 'https://github.com/demo/compare' },
});

describe('update check', () => {
  it('finds a newer APK and unreleased Worker commits, sending no token', async () => {
    const gh = github({
      [RUNS]: run(NEWER),
      [`${API}/compare/${APP}...${NEWER}`]: compare('ahead', 2),
      [`${API}/compare/${WORKER}...main`]: compare('ahead', 3),
    });
    const check = await checkUpdates(
      { appCommit: APP, workerCommit: WORKER, web: false },
      gh.fetchFn,
    );
    expect(check).toEqual({
      app: {
        kind: 'newer',
        sha: NEWER,
        date: '2026-12-06',
        url: 'https://github.com/demo/run/1',
      },
      worker: { kind: 'behind', commits: 3, url: 'https://github.com/demo/compare' },
    });
    expect(gh.calls).toHaveLength(3);
    for (const c of gh.calls) {
      expect(c.url.startsWith(API)).toBe(true);
      expect(JSON.stringify(c.init?.headers)).not.toMatch(/authorization/i);
    }
  });

  it('says current when this app is the newest build or newer, and the backend runs main', async () => {
    const same = github({
      [RUNS]: run(APP),
      [`${API}/compare/${WORKER}...main`]: compare('identical', 0),
    });
    expect(
      await checkUpdates({ appCommit: APP, workerCommit: WORKER, web: false }, same.fetchFn),
    ).toEqual({ app: { kind: 'current' }, worker: { kind: 'current' } });
    expect(same.calls).toHaveLength(2);

    const ahead = github({
      [RUNS]: run(NEWER),
      [`${API}/compare/${APP}...${NEWER}`]: compare('behind', 0),
      [`${API}/compare/${WORKER}...main`]: compare('behind', 0),
    });
    expect(
      await checkUpdates({ appCommit: APP, workerCommit: WORKER, web: false }, ahead.fetchFn),
    ).toEqual({ app: { kind: 'current' }, worker: { kind: 'current' } });
  });

  it('offers main build to an app built from a pull request', async () => {
    const gh = github({
      [RUNS]: run(NEWER),
      [`${API}/compare/${APP}...${NEWER}`]: compare('diverged', 4),
      [`${API}/compare/${WORKER}...main`]: compare('identical', 0),
    });
    const check = await checkUpdates(
      { appCommit: APP, workerCommit: WORKER, web: false },
      gh.fetchFn,
    );
    expect(check.app).toMatchObject({ kind: 'newer', sha: NEWER });
  });

  it('says why it cannot tell: no commit, GitHub unreachable or rate-limited, unknown commit', async () => {
    const local = github({ [`${API}/compare/${WORKER}...main`]: compare('identical', 0) });
    const noCommit = await checkUpdates(
      { appCommit: '', workerCommit: WORKER, web: false },
      local.fetchFn,
    );
    expect(noCommit.app).toEqual({
      kind: 'unknown',
      reason: 'This app was not built by GitHub Actions, so its version is not known.',
    });
    expect(local.calls).toHaveLength(1);

    const offline = github({
      [RUNS]: 'offline',
      [`${API}/compare/${WORKER}...main`]: { status: 403 },
    });
    const down = await checkUpdates(
      { appCommit: APP, workerCommit: WORKER, web: false },
      offline.fetchFn,
    );
    expect(down.app).toEqual({
      kind: 'unknown',
      reason: 'Could not reach GitHub to check. Try again later.',
    });
    expect(down.worker).toEqual(down.app);

    const unknown = github({ [API]: { body: {} }, [RUNS]: { body: { workflow_runs: [] } } });
    const none = await checkUpdates(
      { appCommit: APP, workerCommit: WORKER, web: false },
      unknown.fetchFn,
    );
    expect(none.app).toMatchObject({ kind: 'unknown', reason: /no finished Android build/ });
    expect(none.worker).toMatchObject({ kind: 'unknown', reason: /does not know the commit/ });
  });

  it('says so when the repository is private, with pages that open once signed in', async () => {
    // GitHub answers "not found" to everything about a private repository.
    const { fetchFn, calls } = github({});
    const { app, worker } = await checkUpdates(
      { appCommit: APP, workerCommit: WORKER, web: false },
      fetchFn,
    );
    expect(app).toMatchObject({
      kind: 'unknown',
      reason: /repository is private/,
      url: 'https://github.com/ReddyAI/manaclaude/actions/workflows/android.yml?query=branch%3Amain',
    });
    expect(worker).toMatchObject({
      kind: 'unknown',
      reason: /repository is private/,
      url: `https://github.com/ReddyAI/manaclaude/compare/${WORKER}...main`,
    });
    expect(calls.map((c) => c.url).sort()).toEqual(
      [API, RUNS, `${API}/compare/${WORKER}...main`].sort(),
    );
  });

  it('on the web, only asks about the backend, and says reload when the page is older', async () => {
    const gh = github({ [`${API}/compare/${WORKER}...main`]: compare('identical', 0) });
    expect(
      await checkUpdates({ appCommit: APP, workerCommit: WORKER, web: true }, gh.fetchFn),
    ).toEqual({ app: { kind: 'reload' }, worker: { kind: 'current' } });
    expect(
      (await checkUpdates({ appCommit: WORKER, workerCommit: WORKER, web: true }, gh.fetchFn)).app,
    ).toEqual({ kind: 'current' });
    expect(gh.calls.every((c) => c.url.includes('/compare/'))).toBe(true);
  });
});

const status = (over: Partial<WorkerStatusResponse> = {}): WorkerStatusResponse => ({
  release: WORKER,
  now: '2026-12-07T09:00:00.000Z',
  nightly: { day: '2026-12-06', phase: 'done', running: false },
  rates: { newestDate: '2026-12-06', asOf: '2026-12-06T16:00:00.000Z' },
  ...over,
});

describe('status lines', () => {
  it('describes the night jobs: not run, finished, at a step, running, stuck', () => {
    expect(nightlyLine(status({ nightly: { day: null, phase: null, running: false } })).text).toBe(
      'The night jobs have not run yet.',
    );
    expect(nightlyLine(status()).text).toBe('Finished for the night of Dec 6.');
    expect(
      nightlyLine(status({ nightly: { day: '2026-12-06', phase: 'categorize', running: false } }))
        .text,
    ).toBe('At categories for the night of Dec 6; the next step runs within five minutes.');
    expect(
      nightlyLine(status({ nightly: { day: '2026-12-06', phase: 'alerts', running: true } })).text,
    ).toBe('Working on alerts for the night of Dec 6.');
    const stuck = nightlyLine(
      status({ nightly: { day: '2026-12-03', phase: 'merchants', running: false } }),
    );
    expect(stuck).toEqual({
      text: "The night jobs have not moved since the night of Dec 3. Check the backend's logs in Cloudflare.",
      tone: 'pending',
    });
  });

  it('describes rates: recent, stale, none', () => {
    expect(ratesLine(status())).toEqual({
      text: 'The newest exchange rate is from Dec 6, published 17 h ago.',
      tone: 'muted',
    });
    expect(ratesLine(status({ rates: { newestDate: '2026-12-01', asOf: null } })).tone).toBe(
      'pending',
    );
    expect(ratesLine(status({ rates: { newestDate: null, asOf: null } })).text).toMatch(
      /No exchange rates yet/,
    );
  });

  it('counts logins by health and names the newest sync', () => {
    const now = Date.parse('2026-12-07T09:00:00Z');
    expect(connectionsLine([], now).text).toBe('Nothing is linked yet.');
    expect(
      connectionsLine(
        [
          { status: 'healthy', lastSuccessfulSyncAt: '2026-12-07T08:48:00Z' },
          { status: 'syncing', lastSuccessfulSyncAt: '2026-12-07T07:00:00Z' },
          { status: 'needs_repair', lastSuccessfulSyncAt: null },
        ],
        now,
      ),
    ).toEqual({
      text: '3 logins linked: 2 working, 1 need repair. Newest sync 12 min ago.',
      tone: 'pending',
    });
    expect(connectionsLine([{ status: 'healthy', lastSuccessfulSyncAt: null }], now).text).toBe(
      '1 login linked: 1 working. None has synced yet.',
    );
  });
});
