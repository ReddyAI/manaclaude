import type { OrderSource } from '@manaclaude/shared';
import type { Job, PageMessage, PageReply } from '../messages';
import { outlineOf } from '../outline';
import { Problem, type Answer, type RunSummary, type ShopRun } from '../shop';

/**
 * Runs a shop's reader in the shop's own tab, where the person is signed in.
 * It asks the background for everything else: what to read, when to go on,
 * and where the orders go. It never sees the key.
 */

declare global {
  // Set in the extension's own world, which the page can't see.
  var passbookReads: boolean | undefined;
}

const TIMEOUT_MS = 45_000;
/** How long Target's page gets to make its first request of its own. */
const KEY_TRIES = 15;

type Reader = (run: ShopRun) => Promise<RunSummary>;
type WithoutShop<T> = T extends { shop: OrderSource } ? Omit<T, 'shop'> : never;

export async function runInPage(shop: OrderSource, read: Reader): Promise<void> {
  if (globalThis.passbookReads) return;
  globalThis.passbookReads = true;
  const tell = async (message: WithoutShop<PageMessage>): Promise<PageReply> => {
    const reply = await chrome.runtime.sendMessage<PageMessage, PageReply | undefined>({
      ...message,
      shop,
    } as PageMessage);
    if (reply?.end) throw new Problem('stopped');
    return reply ?? {};
  };
  try {
    let job = (await tell({ type: 'page/job' })).job;
    if (!job) return;
    for (let n = 0; shop === 'target' && !job.apiKey; n++) {
      if (n >= KEY_TRIES)
        throw new Problem(location.pathname.startsWith('/orders') ? 'changed' : 'signed-out');
      await tell({ type: 'page/pause' });
      job = (await tell({ type: 'page/job' })).job ?? job;
    }
    const summary = await read(shopRun(job, tell));
    await tell({
      type: 'page/end',
      problem: null,
      unread: summary.unread,
      outline: summary.evidence ? outlineOf(summary.evidence) : null,
    });
  } catch (e) {
    const problem = e instanceof Problem ? e : new Problem('offline');
    // After Stop the background knows already, and an extension that was reloaded can't be told.
    if (problem.kind !== 'stopped')
      await tell({
        type: 'page/end',
        problem: problem.kind,
        unread: 0,
        outline: problem.evidence ? outlineOf(problem.evidence) : null,
      }).catch(() => undefined);
  } finally {
    globalThis.passbookReads = false;
  }
}

function shopRun(
  job: Job,
  tell: (message: WithoutShop<PageMessage>) => Promise<PageReply>,
): ShopRun {
  return {
    from: job.from,
    to: job.to,
    known: new Set(job.known),
    get: (url, init) => fetchText(url, init, job.apiKey),
    async pause() {
      await tell({ type: 'page/pause' });
    },
    async progress(done, total) {
      await tell({ type: 'page/progress', done, total });
    },
    async send(orders, keys) {
      await tell({ type: 'page/orders', orders, keys });
    },
  };
}

async function fetchText(
  url: string,
  init: RequestInit = {},
  apiKey: string | null,
): Promise<Answer> {
  const headers = new Headers(init.headers);
  if (apiKey) headers.set('x-api-key', apiKey);
  try {
    const res = await fetch(url, {
      ...init,
      headers,
      credentials: 'include',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { url: res.url, status: res.status, text: await res.text() };
  } catch {
    throw new Problem('offline');
  }
}
