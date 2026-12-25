import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PopupMessage } from '../src/messages';
import { NO_COUNTS, addKnown, getKnown, periodDays, type Last, type Run } from '../src/state';
import { lastText, runText, whenText } from '../src/words';
import { fakeChrome } from './fakes/chrome';

const CODE = 'https://backend.example/#pbo_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';
const connection = { url: 'https://backend.example', key: CODE.split('#')[1]! };
const html = readFileSync(`${import.meta.dirname}/../public/popup.html`, 'utf8');

const last = (more: Partial<Last> = {}): Last => ({
  at: '2026-11-09T15:12:00-06:00',
  counts: { sent: 3, matched: 2, ambiguous: 1, unmatched: 0 },
  unread: 0,
  problem: null,
  sending: null,
  outline: null,
  ...more,
});
const run = (more: Partial<Run> = {}): Run => ({
  shop: 'amazon',
  tabId: 1,
  from: '2026-10-10',
  to: '2026-11-09',
  byHand: true,
  again: false,
  lastSeen: Date.now(),
  tries: 1,
  signIn: false,
  done: 0,
  total: null,
  counts: NO_COUNTS,
  ...more,
});

let chrome_: ReturnType<typeof fakeChrome>;
let asked: PopupMessage[];
let error: string | null;

/** Waits until the popup has caught up with its storage. */
const caughtUp = () => new Promise((done) => setTimeout(done, 20));

async function openPopup(): Promise<void> {
  document.documentElement.innerHTML = html
    .replace(/^[\s\S]*?<html[^>]*>/, '')
    .replace('</html>', '');
  vi.resetModules();
  await import('../src/popup');
  await caughtUp();
}

const button = (name: string | RegExp) =>
  [...document.querySelectorAll('button')].find((b) =>
    typeof name === 'string' ? b.textContent === name : name.test(b.textContent ?? ''),
  );
const card = (shop: string) => document.getElementById(`card-${shop}`)!;
const shown = (id: string) => !document.getElementById(id)!.hidden;

beforeEach(() => {
  chrome_ = fakeChrome();
  asked = [];
  error = null;
  chrome_.api.runtime.sendMessage = async (message) => {
    asked.push(message as PopupMessage);
    return { error };
  };
  vi.stubGlobal('chrome', chrome_.api);
});
afterEach(() => vi.unstubAllGlobals());

describe('the popup without a connection', () => {
  it('asks for the code, and Chrome for the address', async () => {
    await openPopup();
    expect(shown('setup')).toBe(true);
    expect(shown('shops')).toBe(false);
    const code = document.getElementById('code') as HTMLInputElement;
    code.value = CODE;
    button('Connect')!.click();
    await caughtUp();
    expect(chrome_.allowed).toEqual(new Set(['https://backend.example/*']));
    expect(asked).toEqual([{ type: 'popup/connect', code: CODE }]);
    expect(chrome_.api.storage.session.data.has('pending')).toBe(false);
    expect(code.value).toBe('');
  });

  it('says what is wrong with the code', async () => {
    await openPopup();
    error = 'Passbook no longer takes this code. Make a new one there and connect again.';
    (document.getElementById('code') as HTMLInputElement).value = CODE;
    button('Connect')!.click();
    await caughtUp();
    expect(document.getElementById('connect-problem')!.textContent).toBe(error);
    expect(shown('connect-problem')).toBe(true);
  });

  it('says what a no to Chrome’s question means', async () => {
    chrome_.api.permissions.request = async () => false;
    await openPopup();
    (document.getElementById('code') as HTMLInputElement).value = CODE;
    button('Connect')!.click();
    await caughtUp();
    expect(document.getElementById('connect-problem')!.textContent).toMatch(/needs your OK/);
    expect(asked).toEqual([]);
  });

  it('finishes by itself when Chrome’s question had closed it', async () => {
    chrome_.api.storage.session.data.set('pending', CODE);
    chrome_.allowed.add('https://backend.example/*');
    await openPopup();
    expect(asked).toEqual([{ type: 'popup/connect', code: CODE }]);
  });
});

describe('the popup with a connection', () => {
  beforeEach(() => {
    chrome_.api.storage.local.data.set('connection', connection);
  });

  it('starts a shop for the chosen period, and remembers the period', async () => {
    await openPopup();
    expect(shown('setup')).toBe(false);
    expect(document.getElementById('backend')!.textContent).toBe('Sends to backend.example');
    const period = document.getElementById('period') as HTMLSelectElement;
    expect(period.value).toBe('30-days');
    period.value = 'this-year';
    period.dispatchEvent(new Event('change'));
    card('target').querySelector('button')!.click();
    await caughtUp();
    expect(asked).toEqual([
      { type: 'popup/start', shop: 'target', period: 'this-year', again: false },
    ]);
    await openPopup();
    expect((document.getElementById('period') as HTMLSelectElement).value).toBe('this-year');
  });

  it('follows a run and can stop it', async () => {
    await openPopup();
    await chrome_.api.storage.session.set({ 'run:amazon': run({ done: 2, total: 9 }) });
    await caughtUp();
    expect(card('amazon').textContent).toContain('Reading 3 of 9...');
    expect(card('target').textContent).toContain('Not read yet.');
    button('Stop')!.click();
    await caughtUp();
    expect(asked).toEqual([{ type: 'popup/stop', shop: 'amazon' }]);
  });

  it('goes on after a sign-in', async () => {
    chrome_.api.storage.session.data.set('run:target', run({ shop: 'target', signIn: true }));
    await openPopup();
    expect(card('target').textContent).toContain('Sign in to Target in the tab that opened.');
    button("I'm signed in")!.click();
    await caughtUp();
    expect(asked).toEqual([{ type: 'popup/go-on', shop: 'target' }]);
  });

  it('shows the last time, and sends everything again when asked', async () => {
    chrome_.api.storage.local.data.set('last:amazon', last());
    await openPopup();
    expect(card('amazon').textContent).toContain(
      'Sent 3 orders: 2 matched to a charge, 1 to look at in Passbook.',
    );
    button('Send all of them again')!.click();
    await caughtUp();
    expect(asked).toEqual([
      { type: 'popup/start', shop: 'amazon', period: '30-days', again: true },
    ]);
  });

  it('offers the layout of a page it could not read', async () => {
    chrome_.api.storage.local.data.set(
      'last:amazon',
      last({ problem: 'changed', counts: NO_COUNTS, outline: 'main\n p "Aaa 99"' }),
    );
    let copied = '';
    vi.stubGlobal('navigator', {
      clipboard: { writeText: async (text: string) => void (copied = text) },
    });
    await openPopup();
    expect(card('amazon').querySelector('.problem')!.textContent).toMatch(
      /Amazon's pages look different from what this extension knows\.$/,
    );
    button('Copy the page layout for Claude')!.click();
    await caughtUp();
    expect(copied).toContain("Passbook's orders extension 1.0.0 can't read this Amazon page.");
    expect(copied).toContain('main\n p "Aaa 99"');
    expect(button('Copied')).toBeDefined();
  });

  it('switches the daily look and disconnects', async () => {
    await openPopup();
    const daily = document.getElementById('daily') as HTMLInputElement;
    daily.click();
    button('Disconnect')!.click();
    await caughtUp();
    expect(asked).toEqual([{ type: 'popup/daily', on: true }, { type: 'popup/disconnect' }]);
  });
});

describe('what it says', () => {
  it('about a run', () => {
    expect(runText(run())).toBe('Looking through your Amazon purchases...');
    expect(runText(run({ done: 0, total: 0 }))).toBe('Nothing new.');
    expect(runText(run({ done: 9, total: 9 }))).toBe('Reading 9 of 9...');
  });

  it.each<[Partial<Last>, string]>([
    [{ counts: NO_COUNTS }, 'Nothing new.'],
    [{ counts: { ...NO_COUNTS, sent: 1 } }, 'Sent 1 order.'],
    [
      { unread: 2 },
      "Sent 3 orders: 2 matched to a charge, 1 to look at in Passbook. 2 orders couldn't be read.",
    ],
    [{ problem: 'stopped', counts: NO_COUNTS }, 'Stopped.'],
    [
      { problem: 'stopped' },
      'Stopped. Sent 3 orders: 2 matched to a charge, 1 to look at in Passbook.',
    ],
    [
      { problem: 'signed-out', counts: NO_COUNTS },
      'You\'re signed out at Amazon. Press "Get orders" and sign in.',
    ],
    [{ problem: 'worker', sending: 'No.', counts: NO_COUNTS }, 'No.'],
  ])('about the last time: %o', (more, text) => expect(lastText('amazon', last(more))).toBe(text));

  it('about when it was', () => {
    const now = new Date('2026-11-09T18:00:00-06:00');
    expect(whenText('2026-11-09T15:12:00-06:00', now)).toBe('Today, 3:12 PM');
    expect(whenText('2026-11-08T23:50:00-06:00', now)).toBe('Yesterday, 11:50 PM');
    expect(whenText('2026-10-31T09:00:00-05:00', now)).toBe('Oct 31');
  });
});

describe('what it keeps', () => {
  it('knows the days of a period', () => {
    const now = new Date('2026-11-09T18:00:00-06:00');
    expect(periodDays('30-days', now)).toEqual({ from: '2026-10-10', to: '2026-11-09' });
    expect(periodDays('90-days', now)).toEqual({ from: '2026-08-11', to: '2026-11-09' });
    expect(periodDays('this-year', now)).toEqual({ from: '2026-01-01', to: '2026-11-09' });
    expect(periodDays('last-year', now)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('remembers the newest 8000 orders', async () => {
    await addKnown('amazon', ['first']);
    await addKnown(
      'amazon',
      Array.from({ length: 8000 }, (_, n) => `n${n}`),
    );
    const known = await getKnown('amazon');
    expect(known).toHaveLength(8000);
    expect(known).not.toContain('first');
    expect(known.at(-1)).toBe('n7999');
  });
});
