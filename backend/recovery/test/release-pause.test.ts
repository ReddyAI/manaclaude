import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failure, run } from '../operations.ts';

/** How a release begins: it pauses saving in the Worker that runs, whatever its age. */

const SHA = 'a'.repeat(40);
let root: string;
/** The saves the Worker knows of. It is asked every few seconds. */
let writers: () => number;
let asked: number;
let paused: boolean;
/** How many of them there were when it was paused. */
let pausedOver: number;

function answer(input: string | URL | Request, init?: RequestInit) {
  const { host, pathname } = new URL(input instanceof Request ? input.url : input);
  const ok = (result: unknown) => Response.json({ success: true, result });
  if (host === 'api.github.com')
    return Response.json(
      pathname.endsWith('/git/ref/heads/main')
        ? { object: { sha: SHA } }
        : {
            protection_rules: [
              { type: 'required_reviewers', reviewers: [{ reviewer: { login: 'ReddyAI' } }] },
            ],
          },
    );
  if (host === 'api.cloudflare.com') {
    if (pathname.endsWith('/settings')) return ok({ bindings: [{ name: 'MAINTENANCE' }] });
    if (pathname.endsWith('/d1/database')) return ok([{ name: 'manaclaude', uuid: 'invented-db' }]);
    if (pathname.endsWith('/namespaces')) return ok([{ id: 'kv', title: 'manaclaude-oauth' }]);
    return ok({ subdomain: 'invented' });
  }
  const active = writers();
  if (pathname === '/__recovery/maintenance') {
    paused = (JSON.parse(init!.body as string) as { on: boolean }).on;
    pausedOver = active;
  } else asked++;
  return Response.json({
    protocol: 1,
    generation: 3,
    on: paused,
    active,
    drained: paused && !active,
  });
}
/** Runs the step to its end, however long it waits. */
async function prepare() {
  let over = false;
  const running = run('prepare-release').finally(() => (over = true));
  running.catch(() => undefined);
  while (!over) {
    await vi.advanceTimersByTimeAsync(5_000);
    await new Promise((r) => setImmediate(r));
  }
  return running;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'passbook-pause-test-'));
  paused = false;
  pausedOver = 0;
  asked = 0;
  for (const [name, value] of Object.entries({
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'invented/passbook',
    GITHUB_SHA: SHA,
    GITHUB_OUTPUT: '',
    RUNNER_TEMP: root,
    TMPDIR: root,
    CLOUDFLARE_API_TOKEN: 'invented-token',
    CLOUDFLARE_ACCOUNT_ID: 'invented-account',
    BACKUP_PASSPHRASE: 'invented passphrase for this test',
  }))
    vi.stubEnv(name, value);
  vi.stubGlobal('fetch', vi.fn(answer));
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
  await rm(new URL('../../wrangler.deploy.toml', import.meta.url), { force: true });
});

describe('the pause a release begins with', () => {
  it('pauses at once when nothing is being saved', async () => {
    writers = () => 0;
    await prepare();
    expect(paused).toBe(true);
  });

  it('waits for a save that is on its way, and pauses then', async () => {
    writers = () => (asked < 5 ? 1 : 0);
    await prepare();
    expect(paused).toBe(true);
    expect(pausedOver).toBe(0);
  });

  it('pauses nothing when a save never ends, because that pause could not be ended', async () => {
    const began = Date.now();
    writers = () => 1;
    const error = await prepare().then(
      () => null,
      (e: Error) => e,
    );
    expect(paused).toBe(false);
    expect(error?.message).toContain('never finished');
    const said = failure('prepare-release', 'wait for saves to finish', error!.message);
    expect(said).toContain('The release did not begin');
    expect(said).toContain('Nothing was paused');
    expect(said).not.toContain('Maintenance is not automatically resumed');
    // Longer than any save takes, and a dead one is forgotten by then.
    expect(Date.now() - began).toBeGreaterThan(21 * 60_000);
  });

  it('goes on under the pause of a release that stopped before', async () => {
    paused = true;
    writers = () => 1;
    await prepare();
    expect(paused).toBe(true);
  });
});
