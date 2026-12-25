import { addDays } from '@manaclaude/shared';
import { Problem, type Evidence, type RunSummary, type ShopRun } from '../shop';
import {
  invoiceUrl,
  invoicesUrl,
  onlineUrl,
  parseAnswer,
  readInvoice,
  readInvoices,
  readOnlinePage,
  readReceipt,
  readStorePage,
  receiptUrl,
  storeUrl,
  type ListedOrder,
  type OrderPage,
} from './read';

const PAGES_MAX = 120;
/** An online order is charged when it ships, up to about two weeks later. */
const SHIPS_WITHIN = 15;
/** After this many days nothing more of an order is charged. */
const SETTLED_AFTER = 45;

/** Reads Target's online orders and store receipts of the period, one entry for every card charge. */
export async function readTarget(run: ShopRun): Promise<RunSummary> {
  const online = await listed(run, onlineUrl, readOnlinePage, addDays(run.from, -SHIPS_WITHIN));
  await run.pause();
  const store = await listed(run, storeUrl, readStorePage, run.from);
  const todo = [
    ...online.filter((o) => !run.known.has(o.id)).map((o) => ({ o, read: onlineOrder })),
    ...store.filter((o) => !run.known.has(o.id)).map((o) => ({ o, read: storeReceipt })),
  ];
  let unread = 0;
  let evidence: Evidence | null = null;
  for (const [i, { o, read }] of todo.entries()) {
    await run.progress(i, todo.length);
    try {
      await read(run, o);
    } catch (e) {
      // One odd order doesn't end the run; several in a row mean Target changed something.
      if (!(e instanceof Problem) || e.kind !== 'changed') throw e;
      unread += 1;
      evidence ??= e.evidence;
      if (unread >= 4 && unread === i + 1) throw e;
    }
  }
  return { unread, evidence };
}

async function ask(run: ShopRun, url: string): Promise<{ status: number; text: string }> {
  const { status, text } = await run.get(url, { headers: { accept: 'application/json' } });
  if (status === 429 || /px-captcha|press & hold|perimeterx|_pxAppId/i.test(text))
    throw new Problem('robot');
  if (status === 401 || status === 403) throw new Problem('signed-out');
  if (/^\s*</.test(text)) throw new Problem('robot');
  if (status !== 200 && status !== 404) throw new Problem('offline');
  return { status, text };
}

async function listed(
  run: ShopRun,
  url: (page: number) => string,
  read: (answer: ReturnType<typeof parseAnswer>) => OrderPage,
  from: string,
): Promise<ListedOrder[]> {
  const orders: ListedOrder[] = [];
  for (let n = 1; n <= PAGES_MAX; n++) {
    if (n > 1) await run.pause();
    const { status, text } = await ask(run, url(n));
    if (status === 404) break;
    const page = read(parseAnswer(text));
    orders.push(...page.orders.filter((o) => o.day >= from && o.day <= run.to));
    await run.progress(0, null);
    if (n >= page.pages || !page.oldest || page.oldest < from) break;
  }
  return orders;
}

async function onlineOrder(run: ShopRun, order: ListedOrder): Promise<void> {
  await run.pause();
  const { status, text } = await ask(run, invoicesUrl(order.id));
  // 404: nothing of it was charged yet.
  const invoices = status === 404 ? [] : readInvoices(parseAnswer(text));
  for (const { id } of invoices) {
    const key = `${order.id}/${id}`;
    if (run.known.has(key)) continue;
    await run.pause();
    const answer = await ask(run, invoiceUrl(order.id, id));
    if (answer.status === 404) continue;
    await run.send(readInvoice(order, id, parseAnswer(answer.text)), [key]);
  }
  const charged = invoices.reduce((sum, i) => sum + i.amount, 0);
  if (charged >= order.total || order.day < addDays(run.to, -SETTLED_AFTER))
    await run.send([], [order.id]);
}

async function storeReceipt(run: ShopRun, receipt: ListedOrder): Promise<void> {
  await run.pause();
  const { status, text } = await ask(run, receiptUrl(receipt.id));
  if (status === 404) throw new Problem('changed');
  await run.send(readReceipt(receipt, parseAnswer(text)), [receipt.id]);
}
