import type {
  BackupCodesResponse,
  ConnectDeviceResponse,
  OrderKeyCreateResponse,
  TwoStepOnResponse,
  TwoStepSetup,
  TwoStepStatus,
} from '@manaclaude/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { fromBase32, stepAt, stepOfCode, toBase32, totpCode } from '../src/services/totp';
import { newBackupCode } from '../src/services/two-step';
import { db, freshDb, testEnv } from './helpers';
import { connect, getAccessToken, json } from './mcp-client';
import { client, TOKEN } from './worker';

const env = { ...testEnv, CREDENTIALS_SECRET: 'an invented secret for the tests' };
const START = Date.parse('2026-12-27T15:00:00.000Z');

let now = new Date(START);
const { api, raw } = client({ now: () => now }, env);
const later = (seconds: number) => {
  now = new Date(now.getTime() + seconds * 1000);
};
/** What an authenticator app shows, on a phone whose clock is `off` seconds ahead. */
const shows = (key: string, off = 0) => totpCode(key, stepAt(new Date(now.getTime() + off * 1000)));

beforeEach(async () => {
  await freshDb();
  now = new Date(START);
});

type Answer = { error: string; message: string };

/** Sets it up as the app does, from a phone called "Pixel 9". */
async function turnedOn() {
  const { key } = (await api<TwoStepSetup>('POST', '/v1/two-step/setup')).body;
  const on = await api<TwoStepOnResponse>('POST', '/v1/two-step/on', {
    code: await shows(key),
    deviceName: 'Pixel 9',
  });
  expect(on.status).toBe(200);
  later(30);
  return { key, ...on.body };
}
const connects = (code: string, deviceName = 'Chrome on Windows', token = TOKEN) =>
  api<ConnectDeviceResponse & Answer>('POST', '/v1/two-step/connect', { code, deviceName }, token);
const status = async (token: string) =>
  (await api<TwoStepStatus>('GET', '/v1/two-step', undefined, token)).body;

describe('codes', () => {
  /** RFC 6238, appendix B: its key and the SHA-1 column, which has eight digits. */
  const KEY = toBase32(new TextEncoder().encode('12345678901234567890'));
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('are the ones of the RFC at %i seconds', async (seconds, code) => {
    const step = stepAt(new Date(seconds * 1000));
    expect(await totpCode(KEY, step, 8)).toBe(code);
    expect(await totpCode(KEY, step)).toBe(code.slice(2));
  });

  it('come from a key in the base32 of RFC 4648', () => {
    expect(KEY).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    for (const [text, coded] of [
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ] as const) {
      expect(toBase32(new TextEncoder().encode(text))).toBe(coded);
      expect(new TextDecoder().decode(fromBase32(`${coded.toLowerCase()}==`))).toBe(text);
    }
  });

  it('are right one step early or late, and no further', async () => {
    const at = new Date(START);
    const offBy = async (steps: number) =>
      stepOfCode(KEY, await totpCode(KEY, stepAt(at) + steps), at);
    expect(await offBy(0)).toBe(stepAt(at));
    expect(await offBy(-1)).toBe(stepAt(at) - 1);
    expect(await offBy(1)).toBe(stepAt(at) + 1);
    expect(await offBy(-2)).toBeNull();
    expect(await offBy(2)).toBeNull();
  });

  it('for backup are twelve letters that read like no digit', () => {
    const codes = Array.from({ length: 200 }, newBackupCode);
    for (const code of codes) expect(code).toMatch(/^([A-HJ-NP-Z]{4}-){2}[A-HJ-NP-Z]{4}$/);
    expect(new Set(codes).size).toBe(200);
  });
});

describe('turning it on', () => {
  it('waits for a right code, then gives this phone its own token and ten backup codes', async () => {
    expect(await status(TOKEN)).toEqual({
      on: false,
      since: null,
      backupCodesLeft: 0,
      devices: [],
    });
    const setup = await api<TwoStepSetup>('POST', '/v1/two-step/setup');
    expect(setup.status).toBe(201);
    const { key, uri } = setup.body;
    expect(key).toMatch(/^[A-Z2-7]{32}$/);
    expect(uri).toBe(`otpauth://totp/Passbook:owner?secret=${key}&issuer=Passbook`);
    // Nothing changed yet: a key that was never typed right locks nobody out.
    expect((await api('GET', '/v1/categories')).status).toBe(200);
    const wrong = await api<Answer>('POST', '/v1/two-step/on', {
      code: '000000',
      deviceName: 'Pixel 9',
    });
    expect(wrong).toMatchObject({ status: 403, body: { error: 'wrong_code' } });
    expect((await status(TOKEN)).on).toBe(false);

    const on = await api<TwoStepOnResponse>('POST', '/v1/two-step/on', {
      code: await shows(key),
      deviceName: '  Pixel\n9 ',
    });
    expect(on.status).toBe(200);
    expect(on.body.token).toMatch(/^pbd_[A-Za-z0-9_-]{43}$/);
    expect(on.body.backupCodes).toHaveLength(10);
    const at = new Date(START).toISOString();
    expect(on.body.status).toEqual({
      on: true,
      since: at,
      backupCodesLeft: 10,
      devices: [
        {
          id: expect.stringMatching(/^dev_/) as string,
          name: 'Pixel 9',
          connectedAt: at,
          lastUsedAt: at,
          current: true,
        },
      ],
    });
    expect((await api('GET', '/v1/categories', undefined, on.body.token)).status).toBe(200);
  });

  it('takes the newest key only, and none twice', async () => {
    const first = (await api<TwoStepSetup>('POST', '/v1/two-step/setup')).body.key;
    const second = (await api<TwoStepSetup>('POST', '/v1/two-step/setup')).body.key;
    const turnOn = async (key: string, token = TOKEN) =>
      api<TwoStepOnResponse & Answer>(
        'POST',
        '/v1/two-step/on',
        { code: await shows(key), deviceName: 'Pixel 9' },
        token,
      );
    expect((await turnOn(first)).body.error).toBe('wrong_code');
    const { token } = (await turnOn(second)).body;
    expect((await turnOn(second, token)).body.error).toBe('two_step_on');
    expect((await api<Answer>('POST', '/v1/two-step/setup', undefined, token)).body.error).toBe(
      'two_step_on',
    );
  });

  it('says so when no key was made, or the backend has no secret to encrypt it with', async () => {
    const body = { code: '123456', deviceName: 'Pixel 9' };
    expect((await api<Answer>('POST', '/v1/two-step/on', body)).body.error).toBe('no_key');
    const bare = client({}, { ...env, CREDENTIALS_SECRET: '' });
    const refused = await bare.api<Answer>('POST', '/v1/two-step/setup');
    expect(refused).toMatchObject({ status: 503, body: { error: 'not_configured' } });
    expect(refused.body.message).toContain('CREDENTIALS_SECRET');
  });

  it('keeps no key, code or token that a copy of the database would give away', async () => {
    const { key, token, backupCodes } = await turnedOn();
    let copy = '';
    for (const table of ['two_step', 'two_step_codes', 'devices', 'connection_credentials'])
      copy += JSON.stringify((await db.prepare(`SELECT * FROM ${table}`).all()).results);
    for (const secret of [
      key,
      token,
      ...backupCodes,
      ...backupCodes.map((c) => c.replace(/-/g, '')),
    ])
      expect(copy).not.toContain(secret);
  });
});

describe('while it is on', () => {
  it('the API token opens nothing but connecting a device', async () => {
    const { token } = await turnedOn();
    for (const [method, path] of [
      ['GET', '/v1/dataset'],
      ['GET', '/v1/categories'],
      ['GET', '/v1/status'],
      ['GET', '/v1/two-step'],
      ['PATCH', '/v1/settings'],
      ['POST', '/v1/transactions'],
      ['POST', '/v1/orders/key'],
      ['POST', '/v1/orders/import'],
      ['POST', '/v1/two-step/setup'],
      ['POST', '/v1/two-step/off'],
      ['POST', '/v1/two-step/backup-codes'],
      ['GET', '/v1/two-step/connect'],
      ['POST', '/v1/two-step/connect/'],
      ['POST', '/v1/two-step/connect/../off'],
      ['DELETE', `/v1/two-step/devices/${(await status(token)).devices[0]!.id}`],
    ] as const) {
      const refused = await api<Answer>(method, path);
      expect(refused.status, `${method} ${path}`).toBe(403);
      expect(refused.body.error).toBe('code_needed');
      // An app from before this shows the message as it is.
      expect(refused.body.message).toContain('update it first');
    }
    expect((await status(token)).devices).toHaveLength(1);
  });

  it('a wrong API token opens nothing, not even with a right code', async () => {
    const { key, token } = await turnedOn();
    for (const other of ['', 'wrong', `${token}x`, 'pbd_']) {
      const refused = await connects(await shows(key), 'Somebody', other);
      expect(refused.status, other).toBe(401);
    }
    // And none of them counted as a try.
    for (let i = 0; i < 6; i += 1) await connects('000000', 'Somebody', 'wrong');
    expect((await connects(await shows(key))).status).toBe(201);
  });

  it('a phone or browser gets its own token for a code, and isn’t asked again', async () => {
    const { key, token } = await turnedOn();
    const second = await connects(await shows(key));
    expect(second.status).toBe(201);
    later(3 * 86_400);
    expect((await api('GET', '/v1/dataset', undefined, second.body.token)).status).toBe(200);
    const { devices } = await status(second.body.token);
    expect(devices.map((d) => [d.name, d.current])).toEqual([
      ['Chrome on Windows', true],
      ['Pixel 9', false],
    ]);
    expect((await status(token)).devices.find((d) => d.current)?.name).toBe('Pixel 9');
  });

  it('takes a code from a clock that is a little off, once, and none older after it', async () => {
    const { key } = await turnedOn();
    later(300);
    const slow = await shows(key, -30);
    const fast = await shows(key, 30);
    expect((await connects(await shows(key, -60))).body.error).toBe('wrong_code');
    expect((await connects(await shows(key, 60))).body.error).toBe('wrong_code');
    expect((await connects(slow)).status).toBe(201);
    expect((await connects(slow)).body.error).toBe('used_code');
    expect((await connects(`${fast.slice(0, 3)} ${fast.slice(3)}`)).status).toBe(201);
    // The code of the step before the one just used.
    expect((await connects(await shows(key))).body.error).toBe('used_code');
  });

  it('doesn’t take the code that turned it on a second time', async () => {
    const { key } = (await api<TwoStepSetup>('POST', '/v1/two-step/setup')).body;
    const code = await shows(key);
    await api('POST', '/v1/two-step/on', { code, deviceName: 'Pixel 9' });
    const again = await connects(code);
    expect(again).toMatchObject({ status: 403, body: { error: 'used_code' } });
    expect(again.body.message).toContain('Wait for the next one');
  });

  it('one of two devices that send the same code at the same moment gets in', async () => {
    const { key } = await turnedOn();
    const code = await shows(key);
    const both = await Promise.all([connects(code, 'One'), connects(code, 'Two')]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 403]);
  });

  it('takes each backup code once, however it is typed', async () => {
    const { backupCodes, token } = await turnedOn();
    const typed = ` ${backupCodes[0]!.toLowerCase().replaceAll('-', ' ')} `;
    expect((await connects(typed)).status).toBe(201);
    expect((await connects(backupCodes[0]!)).body).toMatchObject({ error: 'wrong_code' });
    expect((await status(token)).backupCodesLeft).toBe(9);
    expect((await connects(backupCodes[1]!)).status).toBe(201);
    expect((await connects('ABCD-EFGH-JKLM')).body.error).toBe('wrong_code');
  });

  it('ten new backup codes take the place of the old ones, for a code', async () => {
    const { key, token, backupCodes } = await turnedOn();
    const renew = async (code: string) =>
      api<BackupCodesResponse & Answer>('POST', '/v1/two-step/backup-codes', { code }, token);
    expect((await renew('000000')).body.error).toBe('wrong_code');
    const fresh = await renew(await shows(key));
    expect(fresh.body.status.backupCodesLeft).toBe(10);
    expect(fresh.body.backupCodes).toHaveLength(10);
    expect((await connects(backupCodes[0]!)).status).toBe(403);
    expect((await connects(fresh.body.backupCodes[9]!)).status).toBe(201);
  });

  it('a backup code still works after CREDENTIALS_SECRET changed', async () => {
    const { key, backupCodes } = await turnedOn();
    const moved = client({ now: () => now }, { ...env, CREDENTIALS_SECRET: 'another one' });
    const say = (code: string) =>
      moved.api<Answer>('POST', '/v1/two-step/connect', { code, deviceName: 'New phone' });
    const unreadable = await say(await shows(key));
    expect(unreadable).toMatchObject({ status: 503, body: { error: 'not_configured' } });
    expect(unreadable.body.message).toContain('Use a backup code');
    expect((await say(backupCodes[0]!)).status).toBe(201);
  });

  it('the Chrome extension’s key goes on sending orders, and only that', async () => {
    const made = await api<OrderKeyCreateResponse>('POST', '/v1/orders/key');
    const { token } = await turnedOn();
    const send = (key: string) =>
      api('POST', '/v1/orders/import', { source: 'target', orders: [] }, key);
    expect((await send(made.body.token)).status).toBe(200);
    expect((await send(token)).status).toBe(200);
    expect((await send(TOKEN)).status).toBe(403);
    for (const path of ['/v1/dataset', '/v1/two-step', '/v1/orders'])
      expect((await api('GET', path, undefined, made.body.token)).status).toBe(401);
    expect((await connects('000000', 'Chrome', made.body.token)).status).toBe(401);
  });

  it('notes when a device was last used, but not at every request or in maintenance', async () => {
    const { token } = await turnedOn();
    const lastUsed = async () =>
      (await db.prepare('SELECT last_used_at FROM devices').first<{ last_used_at: string }>())!
        .last_used_at;
    const before = await lastUsed();
    later(60);
    await api('GET', '/v1/dataset', undefined, token);
    expect(await lastUsed()).toBe(before);
    later(3600);
    // This one is read without asking for admission, so it writes nothing.
    await api('GET', '/v1/two-step', undefined, token);
    expect(await lastUsed()).toBe(before);
    await api('GET', '/v1/dataset', undefined, token);
    expect(await lastUsed()).toBe(now.toISOString());
  });
});

describe('five wrong codes', () => {
  it('stop every try for 15 minutes, from any address, with the right code too', async () => {
    const { key, backupCodes, token } = await turnedOn();
    const from = async (address: string, code: string) => {
      const res = await raw('/v1/two-step/connect', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          'cf-connecting-ip': address,
        },
        body: JSON.stringify({ code, deviceName: 'Somebody' }),
      });
      return (await res.json()) as Answer;
    };
    for (let i = 1; i <= 5; i += 1)
      expect((await from(`192.0.2.${i}`, '000000')).error).toBe('wrong_code');
    const stopped = await from('192.0.2.9', await shows(key));
    expect(stopped).toEqual({
      error: 'too_many_codes',
      message: 'Too many wrong codes. Try again in 15 minutes.',
    });
    expect((await connects(backupCodes[0]!)).status).toBe(429);
    // A device that is connected already doesn't notice.
    expect((await api('GET', '/v1/dataset', undefined, token)).status).toBe(200);
    later(14 * 60 + 30);
    expect((await connects(await shows(key))).body.message).toContain('in 1 minute.');
    later(30);
    expect((await connects(await shows(key))).status).toBe(201);
    // And it counts from the start again.
    for (let i = 1; i <= 4; i += 1) expect((await connects('000000')).status).toBe(403);
    later(30);
    expect((await connects(await shows(key))).status).toBe(201);
  });

  it('count together when they are sent at the same moment', async () => {
    const { key } = await turnedOn();
    const answers = await Promise.all(Array.from({ length: 12 }, () => connects('000000')));
    expect(answers.filter((r) => r.status === 403)).toHaveLength(5);
    expect(answers.filter((r) => r.status === 429)).toHaveLength(7);
    expect((await connects(await shows(key))).status).toBe(429);
  });

  it('are counted only when they look like a code, and start again after a right one', async () => {
    const { key } = await turnedOn();
    for (const text of ['12345', '1234567', 'ABCD', 'ABCDEFGHJKL1'])
      for (let i = 0; i < 2; i += 1) expect((await connects(text)).body.error).toBe('not_a_code');
    for (let i = 0; i < 4; i += 1) await connects('000000');
    expect((await connects(await shows(key))).status).toBe(201);
    for (let i = 0; i < 4; i += 1) expect((await connects('000000')).status).toBe(403);
  });
});

describe('leaving', () => {
  it('a device that was signed out gets nothing more, and is told why', async () => {
    const { key, token } = await turnedOn();
    const lost = (await connects(await shows(key), 'Lost phone')).body.token;
    const { id } = (await status(token)).devices.find((d) => d.name === 'Lost phone')!;
    const left = await api<TwoStepStatus>('DELETE', `/v1/two-step/devices/${id}`, undefined, token);
    expect(left.body.devices.map((d) => d.name)).toEqual(['Pixel 9']);
    const refused = await api<Answer>('GET', '/v1/dataset', undefined, lost);
    expect(refused).toMatchObject({ status: 401, body: { error: 'signed_out' } });
    expect((await api('DELETE', `/v1/two-step/devices/${id}`, undefined, token)).status).toBe(404);
  });

  it('a device whose token is forgotten takes itself off the list', async () => {
    const { key, token } = await turnedOn();
    const other = (await connects(await shows(key))).body.token;
    expect((await api('DELETE', '/v1/two-step/devices/this', undefined, other)).status).toBe(200);
    expect((await status(token)).devices.map((d) => d.name)).toEqual(['Pixel 9']);
  });

  it('turned off for a code, the API token opens everything again and no device token does', async () => {
    const { key, token } = await turnedOn();
    const off = (code: string) =>
      api<TwoStepStatus & Answer>('POST', '/v1/two-step/off', { code }, token);
    expect((await off('000000')).body.error).toBe('wrong_code');
    expect((await off(await shows(key))).body.on).toBe(false);
    expect((await api('GET', '/v1/dataset')).status).toBe(200);
    // 'unauthorized', not 'signed_out': the app goes back to the API token by itself.
    expect(await api<Answer>('GET', '/v1/dataset', undefined, token)).toMatchObject({
      status: 401,
      body: { error: 'unauthorized' },
    });
    expect((await connects(await shows(key))).body.error).toBe('two_step_off');
    for (const table of ['two_step', 'two_step_codes', 'devices', 'connection_credentials'])
      expect((await db.prepare(`SELECT * FROM ${table}`).all()).results).toEqual([]);
    // Turned on again it has a new key.
    later(60);
    expect((await turnedOn()).key).not.toBe(key);
  });
});

describe('Claude and Perplexity', () => {
  it('sign in with the owner password and a code', async () => {
    const { backupCodes } = await turnedOn();
    let page = '';
    const token = await getAccessToken(raw, 'read', {
      code: backupCodes[0]!,
      onPage: async (html, submit) => {
        page = html;
        const refused = await submit('test-owner-password', 'ABCD-EFGH-JKLM');
        expect(refused.status).toBe(401);
        expect(await refused.text()).toContain('That backup code isn&#39;t right');
        expect((await submit('test-owner-password')).status).toBe(401);
      },
    });
    expect(page).toContain('name="code"');
    const mcp = await connect(raw, token);
    const accounts = json(await mcp.callTool({ name: 'list_accounts', arguments: {} }));
    expect(accounts).toHaveProperty('accounts');
    await mcp.close();
  });

  it('can’t use up the tries without the owner password', async () => {
    const { key } = await turnedOn();
    await getAccessToken(raw, 'read', {
      code: await totpCode(key, stepAt(new Date())),
      onPage: async (_html, submit) => {
        for (let i = 0; i < 6; i += 1) expect((await submit('nope', '000000')).status).toBe(401);
        expect(await db.prepare('SELECT tries FROM two_step').first()).toEqual({ tries: 0 });
      },
    });
  });

  it('aren’t asked for a code while it is off', async () => {
    await getAccessToken(raw, 'read', {
      onPage: (html) => {
        expect(html).not.toContain('name="code"');
        return Promise.resolve();
      },
    });
  });
});
