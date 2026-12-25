import { vi } from 'vitest';

/** The part of Chrome the extension uses, in memory. */

type Listener<A extends unknown[]> = (...args: A) => unknown;

function eventOf<A extends unknown[]>() {
  const listeners: Listener<A>[] = [];
  return {
    listeners,
    addListener: (l: Listener<A>) => void listeners.push(l),
    fire: (...args: A) => listeners.map((l) => l(...args)),
  };
}

type Change = Record<string, { oldValue?: unknown; newValue?: unknown }>;

function area(changed: ReturnType<typeof eventOf<[Change, string]>>, name: string) {
  const data = new Map<string, unknown>();
  const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
  return {
    data,
    setAccessLevel: vi.fn(async () => undefined),
    async get(keys?: string | string[] | null) {
      const wanted = keys == null ? [...data.keys()] : [keys].flat();
      return Object.fromEntries(
        wanted.filter((k) => data.has(k)).map((k) => [k, copy(data.get(k))]),
      );
    },
    async set(values: Record<string, unknown>) {
      const change: Change = {};
      for (const [k, v] of Object.entries(values)) {
        change[k] = { oldValue: data.get(k), newValue: v };
        data.set(k, copy(v));
      }
      changed.fire(change, name);
    },
    async remove(keys: string | string[]) {
      for (const k of [keys].flat()) data.delete(k);
      changed.fire({}, name);
    },
    async clear() {
      data.clear();
      changed.fire({}, name);
    },
  };
}

export interface FakeTab {
  id: number;
  windowId: number;
  url: string;
  active: boolean;
  status: 'loading' | 'complete';
}

export const EXTENSION = 'chrome-extension://passbook/';

export function fakeChrome() {
  const onUpdated = eventOf<[number, { status?: string }, Partial<FakeTab>]>();
  const onRemoved = eventOf<[number]>();
  const onAlarm = eventOf<[{ name: string }]>();
  const onSendHeaders = eventOf<[{ requestHeaders: { name: string; value?: string }[] }]>();
  const onMessage = eventOf<[unknown, object, (reply: unknown) => void]>();
  const onChanged = eventOf<[Change, string]>();
  const tabs = new Map<number, FakeTab>();
  const alarms = new Map<string, object>();
  const allowed = new Set<string>();
  let badge = '';
  let lastId = 0;

  /** Whether the shop can be opened as asked, or leads somewhere else (its sign-in). */
  let leadsTo = (url: string) => url;

  const load = (tab: FakeTab, url: string) => {
    tab.url = leadsTo(url);
    tab.status = 'loading';
  };

  /** One message, answered by whoever listens. */
  const send = (message: unknown, sender: object): Promise<unknown> =>
    new Promise((resolve) => {
      const open = onMessage.fire(message, sender, (reply) => resolve(reply)).includes(true);
      if (!open) resolve(undefined);
    });

  const api = {
    storage: { local: area(onChanged, 'local'), session: area(onChanged, 'session'), onChanged },
    tabs: {
      onUpdated,
      onRemoved,
      async create({ url, active }: { url: string; active: boolean }) {
        const tab: FakeTab = { id: ++lastId, windowId: 1, url: '', active, status: 'loading' };
        load(tab, url);
        tabs.set(tab.id, tab);
        return { ...tab };
      },
      async get(id: number) {
        const tab = tabs.get(id);
        if (!tab) throw new Error('No tab with this id');
        return { ...tab };
      },
      async update(id: number, how: { url?: string; active?: boolean }) {
        const tab = tabs.get(id);
        if (!tab) throw new Error('No tab with this id');
        if (how.active) for (const t of tabs.values()) t.active = t === tab;
        if (how.url) load(tab, how.url);
        return { ...tab };
      },
      async remove(id: number) {
        tabs.delete(id);
        onRemoved.fire(id);
      },
    },
    windows: { update: vi.fn(async () => ({})) },
    scripting: { executeScript: vi.fn(async (_: unknown) => []) },
    webRequest: { onSendHeaders },
    alarms: {
      onAlarm,
      get: async (name: string) => alarms.get(name),
      create: async (name: string, how: object) => void alarms.set(name, how),
      clear: async (name: string) => alarms.delete(name),
    },
    permissions: {
      request: async ({ origins }: { origins: string[] }) => {
        for (const o of origins) allowed.add(o);
        return true;
      },
      contains: async ({ origins }: { origins: string[] }) => origins.every((o) => allowed.has(o)),
      remove: async ({ origins }: { origins: string[] }) => {
        for (const o of origins) allowed.delete(o);
        return true;
      },
    },
    action: {
      setBadgeText: async ({ text }: { text: string }) => void (badge = text),
      setBadgeBackgroundColor: async () => undefined,
    },
    runtime: {
      id: 'passbook',
      onMessage,
      getURL: (path: string) => `${EXTENSION}${path}`,
      getManifest: () => ({ version: '1.0.0' }),
      /** A script in a tab sends as that tab: see `fromTab`. */
      sendMessage: async (_: unknown): Promise<unknown> => undefined,
    },
  };

  return {
    api,
    tabs,
    alarms,
    allowed,
    badge: () => badge,
    leads: (to: (url: string) => string) => (leadsTo = to),
    fromPopup: (message: unknown) =>
      send(message, { id: 'passbook', url: `${EXTENSION}popup.html` }),
    fromTab: (tabId: number) => (message: unknown) =>
      send(message, { id: 'passbook', url: tabs.get(tabId)?.url, tab: { id: tabId } }),
    /** The page in the tab has loaded. */
    async loaded(tabId: number) {
      const tab = tabs.get(tabId)!;
      tab.status = 'complete';
      onUpdated.fire(tabId, { status: 'complete' }, { ...tab });
      await settled();
    },
  };
}

/** Lets everything that is under way finish, as long as nothing waits for a timer. */
export async function settled(): Promise<void> {
  for (let i = 0; i < 60; i++) await Promise.resolve();
}
