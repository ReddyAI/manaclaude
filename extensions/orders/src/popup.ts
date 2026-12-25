import type { OrderSource } from '@manaclaude/shared';
import { parseCode, permissionFor } from './connection';
import type { Period, PopupMessage, PopupReply } from './messages';
import { SHOPS } from './shop';
import { getRun, getSaved, isRunning, type Last, type Run } from './state';
import { NAME, lastText, runText, whenText } from './words';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const code = byId<HTMLInputElement>('code');
const connectButton = byId<HTMLButtonElement>('connect-button');
const connectProblem = byId('connect-problem');
const period = byId<HTMLSelectElement>('period');
const daily = byId<HTMLInputElement>('daily');

async function ask(message: PopupMessage): Promise<string | null> {
  try {
    const reply = await chrome.runtime.sendMessage<PopupMessage, PopupReply>(message);
    return reply.error;
  } catch {
    return "That didn't work. Try again.";
  }
}

// ---- Connecting ----

/** Where a code waits while Chrome asks about the address: its question can close this popup. */
const PENDING = 'pending';

async function connect(text: string): Promise<void> {
  connectButton.disabled = true;
  connectProblem.hidden = true;
  const problem = await ask({ type: 'popup/connect', code: text });
  await chrome.storage.session.remove(PENDING);
  connectButton.disabled = false;
  if (problem) {
    connectProblem.textContent = problem;
    connectProblem.hidden = false;
  } else {
    code.value = '';
    await show();
  }
}

byId<HTMLFormElement>('connect').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = code.value;
  const connection = parseCode(text);
  if (!connection) return void connect(text);
  // Chrome only asks right after a click, so nothing is waited for before this.
  void chrome.storage.session.set({ [PENDING]: text });
  void chrome.permissions
    .request({ origins: [permissionFor(connection)] })
    .then(async (allowed) => {
      if (allowed) return connect(text);
      await chrome.storage.session.remove(PENDING);
      connectProblem.textContent = 'Chrome needs your OK for this address, or nothing can be sent.';
      connectProblem.hidden = false;
    });
});

byId('disconnect').addEventListener('click', () => {
  void ask({ type: 'popup/disconnect' }).then(show);
});

daily.addEventListener('change', () => void ask({ type: 'popup/daily', on: daily.checked }));
period.addEventListener('change', () => void chrome.storage.local.set({ period: period.value }));

// ---- The shops ----

function button(label: string, onClick: () => void, className = ''): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

function start(shop: OrderSource, again = false): void {
  void ask({ type: 'popup/start', shop, period: period.value as Period, again }).then(show);
}

function card(shop: OrderSource, run: Run | null, last: Last | undefined): HTMLElement {
  const el = document.createElement('section');
  el.className = 'card';
  el.id = `card-${shop}`;
  const top = document.createElement('div');
  top.className = 'top';
  const title = document.createElement('h2');
  title.textContent = NAME[shop];
  const text = document.createElement('p');
  text.setAttribute('role', 'status');
  const more = document.createElement('div');
  more.className = 'more';
  top.append(title);
  if (run && isRunning(run)) {
    top.append(button('Stop', () => void ask({ type: 'popup/stop', shop }).then(show)));
    text.textContent = runText(run);
    if (run.signIn)
      more.append(
        button("I'm signed in", () => void ask({ type: 'popup/go-on', shop }).then(show), 'quiet'),
      );
  } else {
    const go = button('Get orders', () => start(shop), 'main');
    go.setAttribute('aria-label', `Get orders from ${NAME[shop]}`);
    top.append(go);
    text.textContent = last ? `${whenText(last.at)}. ${lastText(shop, last)}` : 'Not read yet.';
    if (last?.problem && last.problem !== 'stopped') text.className = 'problem';
    if (last && !last.problem)
      more.append(button('Send all of them again', () => start(shop, true), 'quiet'));
    if (last?.outline) more.append(copyButton(shop, last.outline));
  }
  el.append(top, text);
  if (more.childElementCount > 0) el.append(more);
  return el;
}

/** For the person's Claude: how the page is built, with every letter and digit hidden. */
function copyButton(shop: OrderSource, outline: string): HTMLButtonElement {
  const version = chrome.runtime.getManifest().version;
  const el = button(
    'Copy the page layout for Claude',
    () => {
      void navigator.clipboard
        .writeText(
          `Passbook's orders extension ${version} can't read this ${NAME[shop]} page. Its layout, with letters and digits hidden:\n\n${outline}`,
        )
        .then(() => (el.textContent = 'Copied'));
    },
    'quiet',
  );
  return el;
}

async function show(): Promise<void> {
  const saved = await getSaved();
  byId('setup').hidden = saved.connection !== null;
  byId('shops').hidden = saved.connection === null;
  if (!saved.connection) return;
  daily.checked = saved.daily;
  byId('backend').textContent = `Sends to ${new URL(saved.connection.url).host}`;
  const cards = await Promise.all(
    SHOPS.map(async (shop) => card(shop, await getRun(shop), saved.last[shop])),
  );
  byId('cards').replaceChildren(...cards);
}

async function open(): Promise<void> {
  const kept = await chrome.storage.local.get<{ period?: Period }>('period');
  if (kept.period) period.value = kept.period;
  await show();
  chrome.storage.onChanged.addListener(() => void show());
  // The popup was closed by Chrome's question and the answer was yes: finish connecting.
  const { pending } = await chrome.storage.session.get<{ pending?: string }>(PENDING);
  const connection = pending ? parseCode(pending) : null;
  if (
    pending &&
    connection &&
    (await chrome.permissions.contains({ origins: [permissionFor(connection)] }))
  ) {
    code.value = pending;
    await connect(pending);
  }
}

void open();
