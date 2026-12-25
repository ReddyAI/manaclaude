import type { OrderImportItem, OrderSource } from '@manaclaude/shared';
import { CHARGES_URL } from './amazon/charges';
import { parseCode, permissionFor, sendOrders } from './connection';
import type { PageMessage, PageReply, Period, PopupMessage, PopupReply } from './messages';
import { SHOPS, type ProblemKind } from './shop';
import {
  NO_COUNTS,
  addCounts,
  addKnown,
  getConnection,
  getKnown,
  getRun,
  getSaved,
  isRunning,
  periodDays,
  setRun,
  type Last,
  type Run,
} from './state';

/**
 * The part without a page. It opens a tab at the shop, puts the reader in it,
 * times the pauses, and sends what it finds to the person's own Worker. Chrome
 * may stop it between two messages, so everything it needs is in storage.
 */

const START: Record<OrderSource, string> = {
  amazon: CHARGES_URL,
  target: 'https://www.target.com/orders',
};
/** Pauses between two requests, in ms: at least the first, up to the second. */
const PAUSE: Record<OrderSource, readonly [number, number]> = {
  amazon: [1500, 3000],
  target: [3000, 5000],
};
/** A tab that keeps loading itself again gets the reader this many times. */
const TRIES_MAX = 4;
const SIGN_IN = /\/ap\/(signin|mfa|cvf)|\/ax\/claim|\/login\b/;
const DAILY = 'daily';

// The scripts in the shops' tabs can't read what is kept here, the key above all.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

// ---- Starting and ending a run ----

async function start(
  shop: OrderSource,
  period: Period,
  { byHand, again }: { byHand: boolean; again: boolean },
): Promise<string | null> {
  if (!(await getConnection())) return 'Connect to Passbook first.';
  const before = await getRun(shop);
  if (isRunning(before)) return null;
  // One that went silent; its tab is of no use any more.
  if (before) await closeTab(before.tabId);
  const tab = await chrome.tabs.create({ url: START[shop], active: false });
  if (tab.id === undefined) return 'Chrome opened no tab.';
  // Chrome may put tabs nobody looks at to sleep.
  await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => undefined);
  await chrome.storage.session.remove(`stop:${shop}`);
  await setRun(shop, {
    shop,
    tabId: tab.id,
    ...periodDays(period),
    byHand,
    again,
    lastSeen: Date.now(),
    tries: 0,
    signIn: false,
    done: 0,
    total: null,
    counts: NO_COUNTS,
  });
  await showBadge();
  // A page that was there before the run was noted down.
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  if (now?.status === 'complete') await pageLoaded(tab.id, now.url);
  return null;
}

async function end(
  run: Run,
  how: {
    problem: ProblemKind | null;
    unread?: number;
    outline?: string | null;
    sending?: string;
    closeTab?: boolean;
  },
): Promise<void> {
  await setRun(run.shop, null);
  const last: Last = {
    at: new Date().toISOString(),
    counts: run.counts,
    unread: how.unread ?? 0,
    problem: how.problem,
    sending: how.sending ?? null,
    outline: how.outline ?? null,
  };
  await chrome.storage.local.set({ [`last:${run.shop}`]: last });
  if (how.closeTab !== false) await closeTab(run.tabId);
  await showBadge();
}

/** Closes the tab that was opened for reading, unless the person is looking at it. */
async function closeTab(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab && !tab.active) await chrome.tabs.remove(tabId).catch(() => undefined);
}

/** A mark on the icon: dots while something is read, "!" when the last time ended early. */
async function showBadge(): Promise<void> {
  const runs = await Promise.all(SHOPS.map((s) => getRun(s)));
  const { last } = await getSaved();
  const reading = runs.some((r) => isRunning(r));
  const trouble = SHOPS.some((s) => {
    const problem = last[s]?.problem;
    return problem && problem !== 'stopped' && problem !== 'closed';
  });
  await chrome.action.setBadgeText({ text: reading ? '...' : trouble ? '!' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: reading ? '#699fff' : '#ff5c5c' });
}

/** Puts the reader into the tab once the shop's page is there, and again when the page reloads. */
async function pageLoaded(tabId: number, url: string | undefined): Promise<void> {
  for (const shop of SHOPS) {
    const run = await getRun(shop);
    if (!run || run.tabId !== tabId) continue;
    // A page whose address isn't told is one outside the shop, where only a sign-in leads.
    if (!url || SIGN_IN.test(url)) {
      if (!run.signIn) await askToSignIn(run);
    } else if (run.tries >= TRIES_MAX) await end(run, { problem: 'offline' });
    else await read(run);
  }
}

/** Shows the tab with the shop's sign-in. Reading goes on when the shop's page is back in it. */
async function askToSignIn(run: Run): Promise<void> {
  if (!run.byHand) return end(run, { problem: 'signed-out' });
  await setRun(run.shop, { ...run, signIn: true, lastSeen: Date.now() });
  await showTab(run.tabId);
}

async function read(run: Run): Promise<void> {
  await setRun(run.shop, { ...run, signIn: false, tries: run.tries + 1, lastSeen: Date.now() });
  try {
    await chrome.scripting.executeScript({
      target: { tabId: run.tabId },
      files: [`${run.shop}.js`],
    });
  } catch {
    // The tab shows something else than the shop, like Chrome's own "no internet" page.
    await end(run, { problem: 'offline' });
  }
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === 'complete') void pageLoaded(tabId, tab.url);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    for (const shop of SHOPS) {
      const run = await getRun(shop);
      if (run?.tabId === tabId) await end(run, { problem: 'closed', closeTab: false });
    }
  })();
});

// Target's pages send a key of their own with every request. It is taken from there,
// so nothing has to be changed here when Target gives them a new one.
chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    const key = details.requestHeaders?.find((h) => h.name.toLowerCase() === 'x-api-key')?.value;
    if (key) void chrome.storage.session.set({ targetKey: key });
  },
  { urls: ['https://api.target.com/*'] },
  ['requestHeaders'],
);

// ---- What the reader in the tab asks ----

async function fromPage(message: PageMessage, tabId: number | undefined): Promise<PageReply> {
  const run = await getRun(message.shop);
  if (!run || run.tabId !== tabId) return { end: true };
  const stopKey = `stop:${message.shop}`;
  if ((await chrome.storage.session.get(stopKey))[stopKey]) {
    await end(run, { problem: 'stopped' });
    return { end: true };
  }
  const seen = { ...run, lastSeen: Date.now() };
  switch (message.type) {
    case 'page/job': {
      const { targetKey } = await chrome.storage.session.get<{ targetKey?: string }>('targetKey');
      return {
        job: {
          from: run.from,
          to: run.to,
          known: run.again ? [] : await getKnown(message.shop),
          apiKey: message.shop === 'target' ? (targetKey ?? null) : null,
        },
      };
    }
    case 'page/pause': {
      await setRun(message.shop, seen);
      const [least, most] = PAUSE[message.shop];
      // A hidden tab's own timers can be a minute late.
      await new Promise((done) => setTimeout(done, least + Math.random() * (most - least)));
      return {};
    }
    case 'page/progress':
      await setRun(message.shop, { ...seen, done: message.done, total: message.total });
      return {};
    case 'page/orders':
      return keep(seen, message.orders, message.keys);
    case 'page/end': {
      const { problem, unread, outline } = message;
      if (problem === 'signed-out') {
        await askToSignIn(seen);
        // The tab may still show a page from before; loaded again it shows the sign-in.
        if (run.byHand)
          await chrome.tabs.update(run.tabId, { url: START[run.shop] }).catch(() => undefined);
        return {};
      }
      // Amazon's check is done in a moment. Target's goes away by itself after a while.
      const check = problem === 'robot' && run.byHand && run.shop === 'amazon';
      await end(seen, { problem, unread, outline, closeTab: !check });
      if (check) {
        await chrome.tabs.update(run.tabId, { url: START[run.shop] }).catch(() => undefined);
        await showTab(run.tabId);
      }
      return {};
    }
  }
}

async function keep(run: Run, orders: OrderImportItem[], keys: string[]): Promise<PageReply> {
  if (orders.length > 0) {
    const connection = await getConnection();
    const sent = connection
      ? await sendOrders(connection, run.shop, orders)
      : { error: 'Connect to Passbook first.' };
    if ('error' in sent) {
      await end(run, { problem: 'worker', sending: sent.error });
      return { end: true };
    }
    run = { ...run, counts: addCounts(run.counts, orders.length, sent.result) };
  }
  await addKnown(run.shop, keys);
  await setRun(run.shop, { ...run, lastSeen: Date.now() });
  return {};
}

async function showTab(tabId: number): Promise<void> {
  const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
}

// ---- What the popup asks ----

async function connect(code: string): Promise<string | null> {
  const connection = parseCode(code);
  if (!connection) return "This isn't a code from Passbook. Copy all of it.";
  const sent = await sendOrders(connection, 'amazon', []);
  if ('error' in sent) return sent.error;
  const before = await getConnection();
  // Another backend hasn't seen any of the orders yet.
  if (before?.url !== connection.url)
    await chrome.storage.local.remove([
      'known:amazon',
      'known:target',
      'last:amazon',
      'last:target',
    ]);
  await chrome.storage.local.set({ connection });
  await showBadge();
  return null;
}

async function fromPopup(message: PopupMessage): Promise<PopupReply> {
  switch (message.type) {
    case 'popup/connect':
      return { error: await connect(message.code) };
    case 'popup/disconnect': {
      const connection = await getConnection();
      for (const shop of SHOPS) {
        const run = await getRun(shop);
        if (run) await end(run, { problem: 'stopped' });
      }
      await chrome.storage.local.clear();
      await chrome.alarms.clear(DAILY);
      if (connection)
        await chrome.permissions
          .remove({ origins: [permissionFor(connection)] })
          .catch(() => undefined);
      await showBadge();
      return { error: null };
    }
    case 'popup/start':
      return {
        error: await start(message.shop, message.period, { byHand: true, again: message.again }),
      };
    case 'popup/stop': {
      const run = await getRun(message.shop);
      // The reader hears it with its next message; one that is silent is ended here.
      if (run && isRunning(run) && !run.signIn)
        await chrome.storage.session.set({ [`stop:${message.shop}`]: true });
      else if (run) await end(run, { problem: 'stopped' });
      return { error: null };
    }
    case 'popup/go-on': {
      const run = await getRun(message.shop);
      if (run?.signIn) await read(run);
      return { error: null };
    }
    case 'popup/daily':
      await chrome.storage.local.set({ daily: message.on });
      await keepDaily();
      return { error: null };
  }
}

chrome.runtime.onMessage.addListener(
  (message: PageMessage | PopupMessage, sender, reply: (r: PageReply | PopupReply) => void) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.type.startsWith('page/'))
      void fromPage(message as PageMessage, sender.tab?.id).then(reply, () => reply({ end: true }));
    else if (sender.url?.startsWith(chrome.runtime.getURL('')))
      void fromPopup(message as PopupMessage).then(reply, () =>
        reply({ error: "That didn't work. Try again." }),
      );
    else return false;
    return true;
  },
);

// ---- Once a day ----

/** Chrome may forget alarms when it starts again or the extension is updated. */
async function keepDaily(): Promise<void> {
  const { daily } = await getSaved();
  if (!daily) await chrome.alarms.clear(DAILY);
  else if (!(await chrome.alarms.get(DAILY)))
    await chrome.alarms.create(DAILY, { delayInMinutes: 60, periodInMinutes: 24 * 60 });
}

void keepDaily();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== DAILY) return;
  void (async () => {
    const { daily, last } = await getSaved();
    if (!daily) return;
    // Only shops that were read before: a tab that asks to sign in helps nobody.
    for (const shop of SHOPS)
      if (last[shop])
        // Without a window open there is nowhere to put the tab.
        await start(shop, '30-days', { byHand: false, again: false }).catch(() => undefined);
  })();
});
