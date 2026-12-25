import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderImportItem } from '@manaclaude/shared';
import { readAmazon } from '../src/amazon/run';
import { readTarget } from '../src/target/run';
import type { PopupMessage, PopupReply } from '../src/messages';
import { runInPage } from '../src/page/host';
import type { Last, Run } from '../src/state';
import { FakeAmazon, type FakeAnswer, type FakeOrder, type FakeRequest } from './fakes/amazon';
import { fakeChrome, settled } from './fakes/chrome';
import { FAKE_KEY, FakeTarget } from './fakes/target';

// The background, the page scripts and the readers together, with a made-up Chrome, shops and Worker.

const CODE = 'https://backend.example/#pbo_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';
const lamp: FakeOrder = {
  number: '112-0000001-0000001',
  day: '2026-11-03',
  boxes: [[{ title: 'Desk lamp', price: 2400 }]],
  total: 2592,
  charges: [{ day: '2026-11-05', amount: 2592 }],
};
const chair: FakeOrder = {
  number: '112-0000002-0000002',
  day: '2026-10-30',
  boxes: [[{ title: 'Office chair', price: 15000 }]],
  total: 16200,
  charges: [{ day: '2026-10-31', amount: 16200 }],
};

let chrome_: ReturnType<typeof fakeChrome>;
let amazon: FakeAmazon;
let target: FakeTarget;
let worker: {
  status: number;
  got: { source: string; orders: OrderImportItem[]; key: string | null }[];
};

const answer = (a: FakeAnswer) =>
  Object.defineProperty(new Response(a.text, { status: a.status }), 'url', { value: a.url ?? '' });

async function fakeFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const request: FakeRequest = {
    method: init.method ?? 'GET',
    url: input,
    body: init.body?.toString(),
    headers: Object.fromEntries(new Headers(init.headers)),
  };
  if (input.startsWith('https://backend.example/')) {
    const { source, orders } = JSON.parse(request.body!) as {
      source: string;
      orders: OrderImportItem[];
    };
    worker.got.push({ source, orders, key: request.headers!.authorization ?? null });
    if (worker.status === 0) throw new TypeError('Failed to fetch');
    return Response.json(
      {
        new: orders.length,
        updated: 0,
        unchanged: 0,
        matched: orders.length,
        ambiguous: 0,
        unmatched: 0,
      },
      { status: worker.status },
    );
  }
  return answer((input.includes('target.com') ? target : amazon).answer(request));
}

const popup = (message: PopupMessage) => chrome_.fromPopup(message) as Promise<PopupReply>;
const local = (key: string) => chrome_.api.storage.local.data.get(key);
const run = (shop: string) =>
  chrome_.api.storage.session.data.get(`run:${shop}`) as Run | undefined;
const last = (shop: string) => local(`last:${shop}`) as Last;

/** Runs the page script of a tab like Chrome does. Only one tab reads at a time in these tests. */
function inTab(tabId: number, file: string): void {
  chrome_.api.runtime.sendMessage = chrome_.fromTab(tabId);
  void (file === 'amazon.js' ? runInPage('amazon', readAmazon) : runInPage('target', readTarget));
}

/** Goes on until nothing is waiting any more. */
async function finish(): Promise<void> {
  for (let i = 0; i < 80; i++) {
    await settled();
    await vi.advanceTimersByTimeAsync(5000);
  }
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-11-09T12:00:00-06:00') });
  vi.resetModules();
  amazon = new FakeAmazon([lamp, chair]);
  target = new FakeTarget([], []);
  worker = { status: 200, got: [] };
  chrome_ = fakeChrome();
  chrome_.api.scripting.executeScript.mockImplementation(async (how) => {
    const { target: to, files } = how as { target: { tabId: number }; files: string[] };
    inTab(to.tabId, files[0]!);
    return [];
  });
  vi.stubGlobal('chrome', chrome_.api);
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  await import('../src/background');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  globalThis.passbookReads = undefined;
});

const start = (shop: 'amazon' | 'target' = 'amazon', again = false) =>
  popup({ type: 'popup/start', shop, period: '30-days', again });

describe('connecting', () => {
  it('checks the code with an empty list and keeps it from the page scripts', async () => {
    await expect(popup({ type: 'popup/connect', code: ` ${CODE} ` })).resolves.toEqual({
      error: null,
    });
    expect(worker.got).toEqual([
      { source: 'amazon', orders: [], key: `Bearer ${CODE.split('#')[1]}` },
    ]);
    expect(local('connection')).toEqual({
      url: 'https://backend.example',
      key: CODE.split('#')[1],
    });
    expect(chrome_.api.storage.local.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
  });

  it.each([
    ['nonsense', 200, "This isn't a code from Passbook. Copy all of it."],
    [
      'http://backend.example/#pbo_0123456789abcdefghijklmnop',
      200,
      "This isn't a code from Passbook. Copy all of it.",
    ],
    [CODE, 401, 'Passbook no longer takes this code. Make a new one there and connect again.'],
    [CODE, 404, "Your backend is older than this extension and can't take orders yet."],
    [CODE, 0, "Your backend didn't answer. Check your connection and try again."],
  ])('refuses %s with %s', async (code, status, error) => {
    worker.status = status;
    await expect(popup({ type: 'popup/connect', code })).resolves.toEqual({ error });
    expect(local('connection')).toBeUndefined();
  });

  it('needs a connection before anything is read', async () => {
    await expect(start()).resolves.toEqual({ error: 'Connect to Passbook first.' });
    expect(chrome_.tabs.size).toBe(0);
  });

  it('forgets everything on disconnect', async () => {
    chrome_.allowed.add('https://backend.example/*');
    await popup({ type: 'popup/connect', code: CODE });
    await popup({ type: 'popup/daily', on: true });
    await start();
    await chrome_.loaded(1);
    await popup({ type: 'popup/disconnect' });
    await finish();
    expect(chrome_.api.storage.local.data.size).toBe(0);
    expect(chrome_.alarms.size).toBe(0);
    expect(chrome_.allowed.size).toBe(0);
    expect(chrome_.tabs.size).toBe(0);
    expect(worker.got.flatMap((g) => g.orders)).toEqual([]);
  });
});

describe('getting orders', () => {
  beforeEach(async () => {
    await popup({ type: 'popup/connect', code: CODE });
    worker.got = [];
  });

  it('reads in a tab of its own, sends what it finds and closes the tab', async () => {
    await expect(start()).resolves.toEqual({ error: null });
    expect(chrome_.tabs.get(1)).toMatchObject({
      url: 'https://www.amazon.com/cpe/yourpayments/transactions',
      active: false,
    });
    expect(chrome_.badge()).toBe('...');
    await chrome_.loaded(1);
    expect(run('amazon')).toMatchObject({ from: '2026-10-10', to: '2026-11-09', tries: 1 });
    await finish();
    expect(worker.got.map((g) => [g.source, g.orders.map((o) => o.externalOrderId)])).toEqual([
      ['amazon', [lamp.number, chair.number]],
    ]);
    expect(run('amazon')).toBeUndefined();
    expect(chrome_.tabs.size).toBe(0);
    expect(chrome_.badge()).toBe('');
    expect(last('amazon')).toMatchObject({
      counts: { sent: 2, matched: 2, ambiguous: 0, unmatched: 0 },
      problem: null,
      unread: 0,
    });
  });

  it('skips what it sent before, and sends it again when asked to', async () => {
    await start();
    await chrome_.loaded(1);
    await finish();
    worker.got = [];
    await start();
    await chrome_.loaded(2);
    await finish();
    expect(worker.got).toEqual([]);
    expect(last('amazon').counts.sent).toBe(0);
    await start('amazon', true);
    await chrome_.loaded(3);
    await finish();
    expect(worker.got.flatMap((g) => g.orders)).toHaveLength(2);
  });

  it('starts once, however often the button is pressed', async () => {
    await Promise.all([start(), settled().then(() => start())]);
    await start();
    expect(chrome_.tabs.size).toBe(1);
  });

  it('stops when asked to, and keeps what it has', async () => {
    amazon.orders = Array.from({ length: 24 }, (_, n) => ({
      ...lamp,
      number: `112-00001${String(n).padStart(2, '0')}-0000000`,
    }));
    await start();
    await chrome_.loaded(1);
    for (let i = 0; i < 14; i++) await vi.advanceTimersByTimeAsync(3000);
    await popup({ type: 'popup/stop', shop: 'amazon' });
    await finish();
    expect(last('amazon')).toMatchObject({ problem: 'stopped', counts: { sent: 10 } });
    expect((local('known:amazon') as string[]).length).toBe(10);
    expect(chrome_.tabs.size).toBe(0);
  });

  it('says so when the person closes the tab', async () => {
    await start();
    await chrome_.loaded(1);
    await chrome_.api.tabs.remove(1);
    await finish();
    expect(last('amazon').problem).toBe('closed');
    expect(worker.got).toEqual([]);
  });

  it('ends when the Worker refuses, and remembers nothing of it', async () => {
    worker.status = 401;
    await start();
    await chrome_.loaded(1);
    await finish();
    expect(last('amazon')).toMatchObject({
      problem: 'worker',
      sending: 'Passbook no longer takes this code. Make a new one there and connect again.',
    });
    expect(local('known:amazon')).toBeUndefined();
    expect(chrome_.badge()).toBe('!');
  });

  it('tries once more when the Worker does not answer', async () => {
    worker.status = 503;
    await start();
    await chrome_.loaded(1);
    await finish();
    expect(worker.got).toHaveLength(2);
    expect(last('amazon').sending).toBe('Your backend refused the orders (503).');
  });

  it('shows the sign-in and goes on after it', async () => {
    chrome_.leads(() => 'https://www.amazon.com/ap/signin?return_to=x');
    await start();
    await chrome_.loaded(1);
    expect(run('amazon')).toMatchObject({ signIn: true });
    expect(chrome_.tabs.get(1)!.active).toBe(true);
    expect(chrome_.api.scripting.executeScript).not.toHaveBeenCalled();
    // A code by text message, then the shop's page.
    chrome_.tabs.get(1)!.url = 'https://www.amazon.com/ap/mfa?x';
    await chrome_.loaded(1);
    expect(chrome_.api.scripting.executeScript).not.toHaveBeenCalled();
    chrome_.tabs.get(1)!.url = 'https://www.amazon.com/cpe/yourpayments/transactions';
    await chrome_.loaded(1);
    await finish();
    expect(last('amazon')).toMatchObject({ problem: null, counts: { sent: 2 } });
    // The person is looking at that tab, so it stays.
    expect(chrome_.tabs.size).toBe(1);
  });

  it('loads the shop again when the sign-in ran out on the way', async () => {
    amazon.state = 'signed-out';
    await start();
    chrome_.leads(() => 'https://www.amazon.com/ap/signin');
    await chrome_.loaded(1);
    await finish();
    expect(run('amazon')).toMatchObject({ signIn: true });
    expect(chrome_.tabs.get(1)).toMatchObject({
      active: true,
      url: 'https://www.amazon.com/ap/signin',
    });
  });

  it('gives up when signing in doesn’t help', async () => {
    amazon.state = 'signed-out';
    await start();
    for (let i = 0; i < 6 && run('amazon'); i++) {
      await chrome_.loaded(1);
      await finish();
    }
    expect(last('amazon').problem).toBe('offline');
  });

  it('shows Amazon’s check, and leaves the tab open for it', async () => {
    amazon.state = 'robot';
    await start();
    await chrome_.loaded(1);
    await finish();
    expect(last('amazon').problem).toBe('robot');
    expect(chrome_.tabs.get(1)!.active).toBe(true);
  });

  it('keeps the layout of a page it can’t read', async () => {
    amazon.orders = [{ ...lamp, unreadable: true }, chair];
    await start();
    await chrome_.loaded(1);
    await finish();
    expect(last('amazon')).toMatchObject({ problem: null, unread: 1, counts: { sent: 1 } });
    expect(last('amazon').outline).toContain('"Aaaaa 999-9999999-9999999 aaa Aaa Aaaa"');
  });

  it('takes Target’s key from its own page', async () => {
    target.receipts = [
      {
        id: 'r-1',
        at: '2026-11-01T19:34:00-05:00',
        payments: [{ payment_type: 'CREDITCARD', amount: '9.00' }],
        lines: [{ name: 'Dish soap', quantity: 1, price: '9.00' }],
      },
    ];
    await start('target');
    await chrome_.loaded(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(target.asked).toEqual([]);
    chrome_.api.webRequest.onSendHeaders.fire({
      requestHeaders: [{ name: 'Accept' }, { name: 'X-Api-Key', value: FAKE_KEY }],
    });
    await finish();
    expect(last('target')).toMatchObject({ problem: null, counts: { sent: 1 } });
    expect(worker.got[0]).toMatchObject({ source: 'target' });
  });

  it('answers nobody but its own tab', async () => {
    await start();
    await expect(chrome_.fromTab(7)({ type: 'page/job', shop: 'amazon' })).resolves.toEqual({
      end: true,
    });
    // A page's script can't act as the popup.
    await expect(chrome_.fromTab(1)({ type: 'popup/disconnect' })).resolves.toBeUndefined();
    expect(local('connection')).toBeDefined();
  });
});

describe('once a day', () => {
  beforeEach(async () => {
    await popup({ type: 'popup/connect', code: CODE });
    worker.got = [];
  });

  it('looks only at shops that were read before, and never takes the screen', async () => {
    await popup({ type: 'popup/daily', on: true });
    expect(chrome_.alarms.get('daily')).toEqual({ delayInMinutes: 60, periodInMinutes: 1440 });
    chrome_.api.alarms.onAlarm.fire({ name: 'daily' });
    await settled();
    expect(chrome_.tabs.size).toBe(0);

    await start();
    await chrome_.loaded(1);
    await finish();
    amazon.state = 'signed-out';
    chrome_.api.alarms.onAlarm.fire({ name: 'daily' });
    await settled();
    expect(chrome_.tabs.size).toBe(1);
    await chrome_.loaded(2);
    await finish();
    expect(last('amazon').problem).toBe('signed-out');
    expect(chrome_.tabs.size).toBe(0);
    expect(chrome_.badge()).toBe('!');
  });

  it('sets its alarm again when Chrome forgot it', async () => {
    await popup({ type: 'popup/daily', on: true });
    chrome_.alarms.clear();
    vi.resetModules();
    await import('../src/background');
    await settled();
    expect(chrome_.alarms.size).toBe(1);
    await popup({ type: 'popup/daily', on: false });
    expect(chrome_.alarms.size).toBe(0);
  });
});
