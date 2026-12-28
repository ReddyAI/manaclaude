import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EnableBankingBanksResponse,
  EnableBankingLinkStatus,
  LinkDoneResponse,
  LinkOptionsResponse,
  TradeRepublicStartResponse,
} from '@manaclaude/shared';
import rentcastAvm from '../../connectors/fixtures/rentcast/avm.json';
import realieProperty from '../../connectors/fixtures/realie/property.json';
import { selectAll, selectOne } from '../src/db/table';
import { accountsTable, connectionsTable } from '../src/db/tables';
import type { Env } from '../src/env';
import { loadCredentials } from '../src/sync/credentials';
import { workerSocketConnector } from '../src/sync/socket';
import { addAccount, freshDb, testEnv } from './helpers';
import { client } from './worker';

// Every key, token, PIN, code and address below is invented for these tests.
const SECRETS = {
  rentcastKey: 'demo-rentcast-key-6b1d',
  realieKey: 'demo-realie-key-91c0',
  trPin: '4817',
  trSession: 'demo-tr-session-cookie-0a9f77',
  trRefresh: 'demo-tr-refresh-cookie-31bb',
  ebSession: 'demo-eb-session-5d2c',
  ebCode: 'demo-eb-code-0042',
};

let privateKey = '';
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer,
  );
  let bin = '';
  for (const b of pkcs8) bin += String.fromCharCode(b);
  privateKey = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----`;
});

const base: Env = {
  ...testEnv,
  CREDENTIALS_SECRET: 'test-credentials-secret-0123456789',
  PUBLIC_URL: 'https://manaclaude-api.demo.workers.dev',
};
const full = (): Env => ({
  ...base,
  RENTCAST_API_KEY: SECRETS.rentcastKey,
  REALIE_API_KEY: SECRETS.realieKey,
  ENABLEBANKING_APPLICATION_ID: 'demo-eb-app',
  ENABLEBANKING_PRIVATE_KEY: privateKey,
});
const db = base.DB;
const NOW = new Date('2026-11-05T12:00:00.000Z');

type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> };
type Handler = Reply | ((url: URL, body: string) => Reply);

/** A fetch that answers from routes ("METHOD host/path") and records every call. */
function fakeFetch(routes: Record<string, Handler>) {
  const calls: { method: string; url: URL; body: string; headers: Headers }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ method, url, body, headers: new Headers(init?.headers) });
    const key = `${method} ${url.host}${url.pathname}`;
    const h =
      routes[key] ??
      Object.entries(routes).find(([k]) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))?.[1];
    if (!h) return new Response('{"error":"no route"}', { status: 404 });
    const r = typeof h === 'function' ? h(url, body) : h;
    return new Response(r.text ?? JSON.stringify(r.json ?? {}), {
      status: r.status ?? 200,
      headers: r.headers,
    });
  }) as typeof fetch;
  return Object.assign(fn, { calls });
}

const seen: string[] = [];
let spies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(async () => {
  await freshDb();
  seen.length = 0;
  spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      seen.push(args.map(String).join(' '));
    }),
  );
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
});

function api(fetch?: typeof globalThis.fetch, e: Env = full()) {
  const c = client({ fetch, now: () => NOW }, e);
  return {
    async call<T = Record<string, unknown>>(method: string, path: string, body?: unknown) {
      const res = await c.api<T>(method, path, body);
      seen.push(JSON.stringify(res.body));
      return res;
    },
    async raw(path: string) {
      const res = await c.raw(path, { redirect: 'manual' });
      const text = await res.text();
      seen.push(text, res.headers.get('location') ?? '');
      return { status: res.status, text, location: res.headers.get('location') };
    },
  };
}

/** No PIN, cookie, session id or app key may show in a response, a log line or a plain table. */
async function expectNoLeaks() {
  const rows: string[] = [];
  for (const table of [
    'connections',
    'link_sessions',
    'accounts',
    'connection_credentials',
    'idempotency_keys',
  ]) {
    rows.push(JSON.stringify((await db.prepare(`SELECT * FROM ${table}`).all()).results));
  }
  const haystack = [...seen, ...rows].join('\n');
  for (const [name, value] of Object.entries(SECRETS)) {
    expect(haystack.includes(value), `${name} leaked`).toBe(false);
  }
}

describe('link options', () => {
  it('lists the new links and says which Worker secret each one is missing', async () => {
    const res = await api(undefined, base).call<LinkOptionsResponse>('GET', '/v1/link/options');
    expect(res.body.order.property).toEqual(['rentcast', 'realie']);
    expect(res.body.order.bank).toContain('enable_banking');
    expect(res.body.order.brokerage).toContain('trade_republic');
    const by = (id: string) => res.body.connectors.find((c) => c.id === id);
    expect(by('rentcast')?.blockedReason).toMatch(
      /RENTCAST_API_KEY as Worker secret .*wrangler secret put RENTCAST_API_KEY/,
    );
    expect(by('enable_banking')?.blockedReason).toMatch(
      /ENABLEBANKING_APPLICATION_ID and ENABLEBANKING_PRIVATE_KEY as Worker secrets/,
    );
    // Trade Republic needs no app key, only the credentials secret.
    expect(by('trade_republic')).toMatchObject({ configured: true, blockedReason: null });
    const ready = await api().call<LinkOptionsResponse>('GET', '/v1/link/options');
    expect(ready.body.connectors.find((c) => c.id === 'realie')?.configured).toBe(true);
  });
});

describe('property values', () => {
  const rentcastRoutes = () => ({ 'GET api.rentcast.io/v1/avm/value': { json: rentcastAvm } });

  it('refuses plainly when no provider key is set', async () => {
    const a = api(undefined, base);
    const any = await a.call('POST', '/v1/link/property', {
      street: '5500 Demo Lake Dr',
      city: 'San Antonio',
      state: 'TX',
    });
    expect(any.status).toBe(409);
    expect(any.body).toMatchObject({ error: 'not_configured' });
    expect(String(any.body.message)).toMatch(/RENTCAST_API_KEY or REALIE_API_KEY/);
    const named = await a.call('POST', '/v1/link/property', {
      provider: 'realie',
      street: '5500 Demo Lake Dr',
      state: 'TX',
    });
    expect(named.status).toBe(409);
    expect(String(named.body.message)).toMatch(/Realie is not set up yet: add REALIE_API_KEY/);
    expect(await selectAll(db, connectionsTable)).toHaveLength(0);
  });

  it('links an address with RentCast, then the first sync adds the property at its value', async () => {
    const fetch = fakeFetch(rentcastRoutes());
    const a = api(fetch);
    const res = await a.call<LinkDoneResponse>('POST', '/v1/link/property', {
      street: '5500 Demo Lake Dr',
      city: 'San Antonio',
      state: 'tx',
      zip: '78244',
    });
    expect(res.status).toBe(201);
    const id = res.body.connectionIds[0]!;
    expect(await loadCredentials(full(), id)).toEqual({
      RENTCAST_ADDRESS: '5500 Demo Lake Dr, San Antonio, TX 78244',
    });
    expect(fetch.calls).toHaveLength(0);
    const sync = await a.call('POST', `/v1/connections/${id}/sync`);
    expect(sync.body).toMatchObject({ outcome: 'ok' });
    expect(fetch.calls[0]?.headers.get('x-api-key')).toBe(SECRETS.rentcastKey);
    const accounts = await selectAll(db, accountsTable);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      type: 'property',
      connectionId: id,
      balance: 41_250_000,
      currency: 'USD',
    });
    // The same address again is refused.
    const again = await a.call('POST', '/v1/link/property', {
      street: '5500 Demo Lake Dr',
      city: 'San Antonio',
      state: 'TX',
      zip: '78244',
    });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'already_linked' });
    await expectNoLeaks();
  });

  it('lets a property kept by hand take the RentCast value instead of adding a second account', async () => {
    const home = await addAccount({ type: 'property', name: 'Home', balance: 30_000_000 });
    const fetch = fakeFetch(rentcastRoutes());
    const a = api(fetch);
    const res = await a.call<LinkDoneResponse>('POST', '/v1/link/property', {
      provider: 'rentcast',
      street: '5500 Demo Lake Dr',
      city: 'San Antonio',
      state: 'TX',
      accountId: home.id,
    });
    expect(res.status).toBe(201);
    const id = res.body.connectionIds[0]!;
    // Both know of each other at once, not only after the first sync.
    expect(await selectOne(db, connectionsTable, 'id = ?', [id])).toMatchObject({
      accountIds: [home.id],
    });
    await a.call('POST', `/v1/connections/${id}/sync`);
    const accounts = await selectAll(db, accountsTable);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: home.id,
      name: 'Home',
      connectionId: id,
      balance: 41_250_000,
    });
  });

  it('refuses an account that is not a hand-kept USD property', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const inr = await addAccount({ type: 'property', currency: 'INR' });
    const a = api(fakeFetch(rentcastRoutes()));
    const body = { street: '5500 Demo Lake Dr', city: 'San Antonio', state: 'TX' };
    expect(
      (await a.call('POST', '/v1/link/property', { ...body, accountId: card.id })).status,
    ).toBe(409);
    expect((await a.call('POST', '/v1/link/property', { ...body, accountId: inr.id })).status).toBe(
      409,
    );
    expect(
      (await a.call('POST', '/v1/link/property', { ...body, accountId: 'acc_missing1' })).status,
    ).toBe(404);
    expect(await selectAll(db, connectionsTable)).toHaveLength(0);
  });

  it('links with Realie, keeping the city and ZIP to check the match', async () => {
    const fetch = fakeFetch({
      'GET app.realie.ai/api/public/property/address/': { json: realieProperty },
    });
    const a = api(fetch);
    const res = await a.call<LinkDoneResponse>('POST', '/v1/link/property', {
      provider: 'realie',
      street: '5500 Demo Lake Dr',
      city: 'San Antonio',
      state: 'TX',
      zip: '78244',
    });
    expect(res.status).toBe(201);
    const id = res.body.connectionIds[0]!;
    expect(await loadCredentials(full(), id)).toEqual({
      REALIE_ADDRESS: '5500 Demo Lake Dr',
      REALIE_STATE: 'TX',
      REALIE_CITY: 'San Antonio',
      REALIE_ZIP: '78244',
    });
    await a.call('POST', `/v1/connections/${id}/sync`);
    const [acc] = await selectAll(db, accountsTable);
    expect(acc).toMatchObject({ type: 'property', balance: 39_800_000 });
    expect(fetch.calls[0]?.headers.get('authorization')).toBe(SECRETS.realieKey);
  });

  it('asks RentCast for the city', async () => {
    const res = await api().call('POST', '/v1/link/property', {
      provider: 'rentcast',
      street: '5500 Demo Lake Dr',
      state: 'TX',
    });
    expect(res.status).toBe(400);
  });
});

describe('Enable Banking', () => {
  const EB = 'api.enablebanking.com';
  const ebRoutes = () => ({
    [`GET ${EB}/aspsps`]: {
      json: {
        aspsps: [
          {
            name: 'Demo Sparkasse',
            country: 'DE',
            psu_types: ['personal', 'business'],
            maximum_consent_validity: 7_776_000,
          },
          { name: 'Business Only Bank', country: 'DE', psu_types: ['business'] },
        ],
      },
    },
    [`POST ${EB}/auth`]: { json: { url: 'https://bank.example.invalid/consent?x=1' } },
    [`POST ${EB}/sessions`]: {
      json: {
        session_id: SECRETS.ebSession,
        accounts: [{ uid: 'eb-acc-1' }],
        aspsp: { name: 'Demo Sparkasse', country: 'DE' },
      },
    },
  });

  it('refuses plainly when the app keys are not set', async () => {
    const a = api(undefined, base);
    const banks = await a.call('GET', '/v1/link/enable_banking/banks?country=DE');
    expect(banks.status).toBe(503);
    expect(String(banks.body.message)).toMatch(/ENABLEBANKING_APPLICATION_ID/);
    const start = await a.call('POST', '/v1/link/enable_banking/start', {
      country: 'DE',
      bank: 'Demo Sparkasse',
    });
    expect(start.status).toBe(503);
  });

  it('lists personal banks, opens the consent, and the public callback saves the login', async () => {
    const fetch = fakeFetch(ebRoutes());
    const a = api(fetch);
    const banks = await a.call<EnableBankingBanksResponse>(
      'GET',
      '/v1/link/enable_banking/banks?country=de',
    );
    expect(banks.body.banks).toEqual([
      { name: 'Demo Sparkasse', country: 'DE', maxConsentDays: 90 },
    ]);
    expect(fetch.calls[0]?.headers.get('authorization')).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

    const start = await a.call<{ linkId: string; url: string }>(
      'POST',
      '/v1/link/enable_banking/start',
      { country: 'DE', bank: 'Demo Sparkasse', returnUrl: 'billionaire://link' },
    );
    expect(start.status).toBe(200);
    expect(start.body.url).toBe('https://bank.example.invalid/consent?x=1');
    const auth = JSON.parse(fetch.calls.find((c) => c.url.pathname === '/auth')!.body);
    expect(auth).toMatchObject({
      aspsp: { name: 'Demo Sparkasse', country: 'DE' },
      redirect_url: 'https://manaclaude-api.demo.workers.dev/v1/link/enable_banking/callback',
      psu_type: 'personal',
      access: { valid_until: '2027-02-03T12:00:00.000Z' },
    });
    const state = auth.state as string;
    expect(state).toMatch(/^link_[a-f0-9]{32}\.\d+\.[\w-]+$/);

    // The callback has no token: the signed state is the proof.
    const back = await a.raw(
      `/v1/link/enable_banking/callback?state=${encodeURIComponent(state)}&code=${SECRETS.ebCode}`,
    );
    expect(back.status).toBe(302);
    expect(back.location).toMatch(/^billionaire:\/\/link\?link=enable_banking&status=ok/);
    const conn = (await selectAll(db, connectionsTable))[0]!;
    expect(conn).toMatchObject({
      connectorId: 'enable_banking',
      institutionName: 'Demo Sparkasse',
      status: 'syncing',
    });
    expect(await loadCredentials(full(), conn.id)).toEqual({
      ENABLEBANKING_SESSION_ID: SECRETS.ebSession,
    });
    const sessions = fetch.calls.find((c) => c.url.pathname === '/sessions');
    expect(JSON.parse(sessions!.body)).toEqual({ code: SECRETS.ebCode });

    const status = await a.call<EnableBankingLinkStatus>(
      'GET',
      `/v1/link/enable_banking/${start.body.linkId}`,
    );
    expect(status.body).toEqual({
      linkId: start.body.linkId,
      status: 'done',
      completion: { connectionIds: [conn.id], repaired: false },
    });

    const replay = await a.raw(
      `/v1/link/enable_banking/callback?state=${encodeURIComponent(state)}&code=${SECRETS.ebCode}`,
    );
    expect(replay.status).toBe(400);
    expect(await selectAll(db, connectionsTable)).toHaveLength(1);
    await expectNoLeaks();
  });

  it('ends the attempt when the bank says no, and refuses an unknown bank', async () => {
    const fetch = fakeFetch(ebRoutes());
    const a = api(fetch);
    const unknown = await a.call('POST', '/v1/link/enable_banking/start', {
      country: 'DE',
      bank: 'Business Only Bank',
    });
    expect(unknown.status).toBe(400);
    const start = await a.call<{ linkId: string }>('POST', '/v1/link/enable_banking/start', {
      country: 'DE',
      bank: 'Demo Sparkasse',
    });
    const state = JSON.parse(fetch.calls.filter((c) => c.url.pathname === '/auth').at(-1)!.body)
      .state as string;
    const back = await a.raw(
      `/v1/link/enable_banking/callback?state=${encodeURIComponent(state)}&error=access_denied`,
    );
    expect(back.status).toBe(400);
    expect(back.text).toMatch(/did not give access/);
    const status = await a.call<EnableBankingLinkStatus>(
      'GET',
      `/v1/link/enable_banking/${start.body.linkId}`,
    );
    expect(status.body.status).toBe('failed');
    expect(fetch.calls.some((c) => c.url.pathname === '/sessions')).toBe(false);
    expect(await selectAll(db, connectionsTable)).toHaveLength(0);
  });

  it('refuses a forged state without calling the bank', async () => {
    const fetch = fakeFetch(ebRoutes());
    const res = await api(fetch).raw(
      '/v1/link/enable_banking/callback?state=link_00000000000000000000000000000000.9999999999.x&code=c',
    );
    expect(res.status).toBe(400);
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('Trade Republic', () => {
  const TR = 'api.traderepublic.com';
  const trRoutes = (codes: Record<string, Reply>) => ({
    [`POST ${TR}/api/v1/auth/web/login`]: (_u: URL, body: string) =>
      JSON.parse(body).pin === SECRETS.trPin
        ? { json: { processId: 'proc-demo-0001-aaaa', countdownInSeconds: 30, '2fa': 'APP' } }
        : { status: 401, json: { errors: [{ errorCode: 'AUTHENTICATION_ERROR' }] } },
    [`POST ${TR}/api/v1/auth/web/login/proc-demo-0001-aaaa/*`]: (u: URL) =>
      codes[u.pathname.split('/').at(-1)!] ?? {
        status: 400,
        json: { errors: [{ errorCode: 'VALIDATION_CODE_INVALID' }] },
      },
  });
  const ok: Reply = {
    json: {},
    headers: {
      'set-cookie': `tr_session=${SECRETS.trSession}; Path=/; Secure; HttpOnly, tr_refresh=${SECRETS.trRefresh}; Path=/; Secure; HttpOnly`,
    },
  };

  it('signs in with phone and PIN, takes the code, and stores only the session cookie', async () => {
    const fetch = fakeFetch(trRoutes({ '7351': ok }));
    const a = api(fetch);
    const start = await a.call<TradeRepublicStartResponse>(
      'POST',
      '/v1/link/trade_republic/start',
      { phoneNumber: '+49 151 0000 0000', pin: SECRETS.trPin, idempotencyKey: 'tr-key-1' },
    );
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ channel: 'app', countdownSeconds: 30 });
    expect(JSON.parse(fetch.calls[0]!.body)).toEqual({
      phoneNumber: '+4915100000000',
      pin: SECRETS.trPin,
    });

    // A wrong code can be typed again.
    const wrong = await a.call('POST', `/v1/link/trade_republic/${start.body.linkId}/code`, {
      code: '0000',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ error: 'link_input' });

    const done = await a.call<LinkDoneResponse>(
      'POST',
      `/v1/link/trade_republic/${start.body.linkId}/code`,
      { code: '7351' },
    );
    expect(done.status).toBe(201);
    const id = done.body.connectionIds[0]!;
    expect(await loadCredentials(full(), id)).toEqual({
      TRADEREPUBLIC_SESSION: `tr_session=${SECRETS.trSession}`,
    });
    expect(await selectOne(db, connectionsTable, 'id = ?', [id])).toMatchObject({
      connectorId: 'trade_republic',
      status: 'syncing',
    });
    // A repeat after a lost answer gets the same result and calls nobody.
    const calls = fetch.calls.length;
    const repeat = await a.call<LinkDoneResponse>(
      'POST',
      `/v1/link/trade_republic/${start.body.linkId}/code`,
      { code: '7351' },
    );
    expect(repeat.body).toEqual(done.body);
    expect(fetch.calls).toHaveLength(calls);
    await expectNoLeaks();
  });

  it('refuses a wrong PIN without starting a session', async () => {
    const a = api(fakeFetch(trRoutes({})));
    const res = await a.call('POST', '/v1/link/trade_republic/start', {
      phoneNumber: '+4915100000000',
      pin: '1111',
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'link_input' });
    expect((await db.prepare('SELECT * FROM link_sessions').all()).results).toHaveLength(0);
    const badPhone = await a.call('POST', '/v1/link/trade_republic/start', {
      phoneNumber: '0151 0000 0000',
      pin: SECRETS.trPin,
    });
    expect(badPhone.status).toBe(400);
    await expectNoLeaks();
  });
});

describe('Worker sockets', () => {
  it('opens an outbound socket by upgrade and passes text both ways', async () => {
    const pair = new WebSocketPair();
    const [mine, theirs] = Object.values(pair) as [WebSocket, WebSocket];
    theirs.accept();
    theirs.addEventListener('message', (e) => theirs.send(`echo ${String(e.data)}`));
    const asked: { url: string; headers: Headers }[] = [];
    const connect = workerSocketConnector('Demo', async (url, init) => {
      asked.push({ url, headers: new Headers(init?.headers) });
      return new Response(null, { status: 101, webSocket: mine });
    });
    const socket = await connect('wss://stream.example.invalid', { Cookie: 'a=b' });
    expect(asked[0]?.url).toBe('https://stream.example.invalid');
    expect(asked[0]?.headers.get('upgrade')).toBe('websocket');
    expect(asked[0]?.headers.get('cookie')).toBe('a=b');
    const got = new Promise<string>((resolve) => socket.onMessage(resolve));
    socket.send('hello');
    expect(await got).toBe('echo hello');
    socket.close();
  });

  it('fails with a provider error when the server does not upgrade', async () => {
    const connect = workerSocketConnector('Demo', async () => new Response('no', { status: 403 }));
    await expect(connect('wss://stream.example.invalid')).rejects.toThrow(/HTTP 403/);
  });

  it('keeps every new link route behind the token except the bank callback', async () => {
    const c = client({}, full());
    for (const [method, path] of [
      ['POST', '/v1/link/property'],
      ['GET', '/v1/link/enable_banking/banks?country=DE'],
      ['POST', '/v1/link/enable_banking/start'],
      ['POST', '/v1/link/trade_republic/start'],
    ] as const) {
      expect(
        (await c.api(method, path, method === 'GET' ? undefined : {}, null)).status,
        path,
      ).toBe(401);
    }
    expect((await c.raw('/v1/link/enable_banking/callback')).status).toBe(400);
  });
});
