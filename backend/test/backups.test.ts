import type { AlertsResponse, WorkerStatusResponse } from '@manaclaude/shared';
import { createExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coordinator, tracked } from '../src/maintenance';
import { lateBackup } from '../src/services/backups';
import { alertStep } from '../src/nightly/analysis';
import { db, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** What the Worker does for the backup every Sunday (.github/workflows/backup-production.yml). */

const env = {
  ...testEnv,
  RECOVERY_OPERATOR_TOKEN: 'invented-operator-token',
  RELEASE_COMMIT: 'a'.repeat(40),
};
interface State {
  on: boolean;
  active: number;
  drained: boolean;
  generation: number;
  until?: number;
  timedHolds?: boolean;
  restores?: boolean;
}

/** As the workflows ask, with the operator's token. */
async function operate(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return client({}, env).raw(`/__recovery/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: 'Bearer invented-operator-token', ...headers },
    body:
      body === undefined || body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body),
  });
}
const state = async () => (await (await operate('status')).json()) as State;
const off = async () =>
  operate('maintenance', { on: false, generation: (await state()).generation });
const save = () => client({}, env).api('PATCH', '/v1/settings', { aiEnabled: false });

beforeEach(async () => {
  await freshDb();
  await off();
});
afterEach(() => vi.useRealTimers());

describe("a backup's pause", () => {
  it('says that it knows them, and pauses saving for as long as it is asked', async () => {
    expect(await state()).toMatchObject({ on: false, timedHolds: true, restores: true });
    expect((await operate('maintenance', { on: true, minutes: 45 })).status).toBe(200);
    expect(await state()).toMatchObject({ on: true, drained: true });
    expect((await save()).status).toBe(503);
    await off();
    expect((await save()).status).toBe(200);
  });

  it('ends by itself when nobody ends it, and what was proved under it counts no more', async () => {
    await operate('maintenance', { on: true, minutes: 45 });
    const { generation } = await state();
    await operate('proof', { proof: 'b'.repeat(64), generation });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 44 * 60_000 });
    expect((await save()).status).toBe(503);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect((await save()).status).toBe(200);
    const after = await state();
    expect(after).toMatchObject({ on: false, drained: false });
    expect(after.generation).toBeGreaterThan(generation);
    expect(after).not.toHaveProperty('proof');
    expect(after).not.toHaveProperty('until');
  });

  it('never takes over the pause of a release', async () => {
    await operate('maintenance', { on: true });
    expect((await operate('maintenance', { on: true, minutes: 45 })).status).toBe(503);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60 * 60_000 });
    expect((await state()).on).toBe(true);
    expect((await save()).status).toBe(503);
  });

  it('becomes an ordinary one when a release begins under it', async () => {
    await operate('maintenance', { on: true, minutes: 1 });
    await operate('maintenance', { on: true });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 });
    expect((await state()).on).toBe(true);
  });

  it('can be ended while a save is unfinished, which an ordinary one can not', async () => {
    let finish!: () => void;
    const saving = tracked(testEnv, createExecutionContext(), () => {
      return new Promise<Response>((done) => {
        finish = () => done(new Response('saved'));
      });
    });
    await vi.waitFor(async () => expect((await state()).active).toBe(1));
    await operate('maintenance', { on: true, minutes: 45 });
    expect(await state()).toMatchObject({ on: true, drained: false });
    expect((await off()).status).toBe(200);
    expect((await state()).on).toBe(false);
    await operate('maintenance', { on: true });
    expect((await off()).status).toBe(503);
    finish();
    await saving;
    expect((await off()).status).toBe(200);
  });

  it('takes no other length than a backup needs', async () => {
    for (const minutes of [0, -1, 1.5, 61, '45'])
      expect((await operate('maintenance', { on: true, minutes })).status).toBe(400);
    expect((await operate('maintenance', { on: false, generation: 1, minutes: 5 })).status).toBe(
      400,
    );
    expect((await state()).on).toBe(false);
  });
});

describe('a file that is put back', () => {
  const about = (value: object) => ({
    'x-recovery-object': encodeURIComponent(JSON.stringify(value)),
  });
  it('comes with all that was known about it, and only while nothing is saved', async () => {
    const file = {
      key: 'vault/invented ü',
      httpMetadata: { contentType: 'text/csv', cacheExpiry: '2027-01-01T00:00:00.000Z' },
      customMetadata: { fileName: 'März.csv' },
    };
    const bytes = new TextEncoder().encode('Date,Amount');
    expect((await operate('put-object', bytes, about(file))).status).toBe(503);
    await operate('maintenance', { on: true });
    expect((await operate('put-object', bytes, about(file))).status).toBe(200);
    const saved = (await testEnv.FILES.get(file.key))!;
    expect(await saved.text()).toBe('Date,Amount');
    expect(saved.httpMetadata).toEqual({
      contentType: 'text/csv',
      cacheExpiry: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(saved.customMetadata).toEqual({ fileName: 'März.csv' });
    expect((await operate('put-object', bytes)).status).toBe(400);
    expect((await operate('put-object', bytes, about({ key: '' }))).status).toBe(400);
  });
  it('needs the token of the workflows', async () => {
    await coordinator(testEnv, 'on');
    const res = await client({}, env).raw('/__recovery/put-object', {
      method: 'POST',
      headers: { authorization: 'Bearer test-app-token', ...about({ key: 'vault/x' }) },
      body: 'x',
    });
    expect(res.status).toBe(401);
  });
});

describe('when the last backup was made', () => {
  const status = async () =>
    (await client({}, env).api<WorkerStatusResponse>('GET', '/v1/status')).body;
  const alerts = async () =>
    (await client({}, env).api<AlertsResponse>('GET', '/v1/alerts')).body.alerts;
  const night = async (today: string) => {
    const { writes } = await alertStep(env, '~', null, today);
    if (writes.length) await db.batch(writes);
  };

  it('shows in Status once the workflow says so', async () => {
    expect((await status()).backup).toBeNull();
    expect((await operate('backed-up', { at: 'not a time' })).status).toBe(400);
    await operate('backed-up', { at: '2027-01-10T09:26:00.000Z', run: '4711' });
    await operate('backed-up', { at: '2027-01-03T09:26:00.000Z', run: '4700; --' });
    expect((await status()).backup).toEqual({ at: '2027-01-10T09:26:00.000Z', run: '4711' });
    expect((await db.prepare('SELECT run FROM backups ORDER BY made_at').all()).results).toEqual([
      { run: null },
      { run: '4711' },
    ]);
  });

  it('brings one alert after ten days without, which the next backup takes away', async () => {
    await night('2027-01-20');
    expect(await alerts()).toEqual([]);
    await operate('backed-up', { at: '2027-01-10T09:26:00.000Z', run: '4711' });
    await night('2027-01-19');
    expect(await alerts()).toEqual([]);
    await night('2027-01-20');
    await night('2027-01-21');
    const [alert, ...more] = await alerts();
    expect(more).toEqual([]);
    expect(alert).toMatchObject({ type: 'backup', transactionId: null, amount: null });
    expect(alert!.message).toContain('last backed up on Jan 10.');
    // Put away, it doesn't come back for the same gap.
    await client({}, env).api('POST', `/v1/alerts/${alert!.id}/dismiss`);
    await night('2027-01-22');
    expect(await alerts()).toEqual([]);
    await operate('backed-up', { at: '2027-01-23T09:26:00.000Z', run: '4712' });
    await night('2027-02-02');
    expect((await alerts())[0]!.message).toContain('Jan 23');
    expect(await lateBackup(db, '2027-02-01')).toEqual([]);
  });
});
