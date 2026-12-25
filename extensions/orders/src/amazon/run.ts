import { Problem, partIds, type RunSummary, type ShopRun } from '../shop';
import {
  CHARGES_DATA_URL,
  CHARGES_URL,
  readChargesPage,
  readMoreData,
  type AmazonCharge,
  type ChargesPage,
  type NextCharges,
} from './charges';
import { chargesToOrders } from './build';
import { LIST_PAGE, listUrl, readOrderList, type ListedOrder } from './orderList';
import { orderUrl, readOrderPage, type AmazonOrderPage } from './orderPage';

/** More pages than anyone's year has. Ends a list that would go on forever. */
const PAGES_MAX = 120;
/** Orders handed over at a time, so a run that is stopped keeps what it has. */
const BATCH = 10;

/**
 * Reads the card charges of the period, then the page of every order among
 * them that isn't known yet. When Amazon's list of charges can't be read, the
 * order history is used in its place, with each order's total as one charge.
 */
export async function readAmazon(run: ShopRun): Promise<RunSummary> {
  let charges: AmazonCharge[] | null = null;
  try {
    charges = await readCharges(run);
  } catch (e) {
    if (!(e instanceof Problem) || e.kind !== 'changed') throw e;
  }
  return charges ? sendCharges(run, charges) : sendListed(run, await readList(run));
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

/** A page of Amazon's, once it's clear that it's neither the sign-in nor the robot check. */
async function page(run: ShopRun, url: string, init?: RequestInit): Promise<Document> {
  const answer = await run.get(url, init);
  if (/\/ap\/(signin|mfa|cvf)|\/ax\/claim/.test(answer.url)) throw new Problem('signed-out');
  if (answer.status === 429 || answer.status === 503) throw new Problem('robot');
  const doc = parse(answer.text);
  if (doc.querySelector("form[action*='validateCaptcha'], #captchacharacters"))
    throw new Problem('robot');
  if (doc.querySelector("form[name='signIn']")) throw new Problem('signed-out');
  return doc;
}

async function readCharges(run: ShopRun): Promise<AmazonCharge[]> {
  const charges: AmazonCharge[] = [];
  let next: NextCharges | null = null;
  for (let n = 1; n <= PAGES_MAX; n++) {
    const got: ChargesPage = next
      ? await morePages(run, next)
      : readChargesPage(await page(run, CHARGES_URL));
    charges.push(...got.charges.filter((c) => c.chargedOn >= run.from && c.chargedOn <= run.to));
    await run.progress(0, null);
    next = got.next;
    if (!next || !got.oldest || got.oldest < run.from) break;
    await run.pause();
  }
  return charges;
}

async function morePages(run: ShopRun, next: NextCharges): Promise<ChargesPage> {
  if (next.kind === 'form')
    return readChargesPage(
      await page(run, CHARGES_URL, {
        method: 'POST',
        body: new URLSearchParams(next.fields),
      }),
    );
  const answer = await run.get(CHARGES_DATA_URL, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-amzn-upx-token': next.token,
    },
    body: JSON.stringify({
      type: 'GetTransactions',
      locale: next.locale,
      exclusiveStartKey: next.key,
      widgetName: next.widget,
    }),
  });
  if (answer.status === 401 || answer.status === 403) throw new Problem('signed-out');
  if (answer.status !== 200) throw new Problem(answer.status === 429 ? 'robot' : 'offline');
  return readMoreData(answer.text, next);
}

/** What is remembered of a charge: its order and amount, whatever the entry's own number is. */
const keysOf = (number: string, charges: readonly AmazonCharge[]) =>
  partIds(
    number,
    charges.map((c) => c.amount),
  );

/** The part of a label that says more than the shop's name: "Prime Video", "Whole Foods Market". */
export function tellingLabel(label: string | null): string | null {
  const name = label?.split('*')[0]!.trim() ?? '';
  return /^$|^(amzn|amazon(\.com)?)( mktp\w*| marketplace| us| reta\w*)*\W*$/i.test(name)
    ? null
    : name;
}

async function sendCharges(run: ShopRun, charges: readonly AmazonCharge[]): Promise<RunSummary> {
  const groups = new Map<string, AmazonCharge[]>();
  for (const c of charges) {
    const number = c.orderNumbers[0]!;
    groups.set(number, [...(groups.get(number) ?? []), c]);
  }
  const todo = [...groups].filter(([n, cs]) => keysOf(n, cs).some((k) => !run.known.has(k)));
  const batch = batches(run);
  const unread = new Unread();
  for (const [i, [number, own]] of todo.entries()) {
    await run.progress(i, todo.length);
    // In the order they were made, so a second charge of one amount stays the second.
    own.sort((a, b) => a.chargedOn.localeCompare(b.chargedOn) || a.amount - b.amount);
    const pages: AmazonOrderPage[] = [];
    for (const n of new Set(own.flatMap((c) => c.orderNumbers))) {
      await run.pause();
      pages.push(readOrderPage(await orderPage(run, n)));
    }
    let orders = chargesToOrders(number, own, pages);
    const label = own.map((c) => tellingLabel(c.label)).find((l) => l !== null);
    if (orders.length === 0 && label)
      orders = chargesToOrders(number, own, [
        {
          orderedOn: pages[0]?.orderedOn ?? null,
          total: null,
          subtotal: null,
          cancelled: false,
          boxes: [[{ title: label, quantity: 1, amount: null }]],
        },
      ]);
    if (orders.length > 0) await batch.add(orders, keysOf(number, own));
    else unread.add(i + 1);
  }
  await batch.flush();
  return unread;
}

/** Orders that couldn't be read, with the first one's page for the report about it. */
class Unread implements RunSummary {
  unread = 0;
  evidence: Document | null = null;

  /** `tried`: how many orders were looked at so far. */
  add(tried: number): void {
    this.unread += 1;
    this.evidence ??= lastPage;
    // Nothing at all could be read: Amazon builds its pages another way now.
    if (this.unread >= 4 && this.unread === tried)
      throw new Problem('changed', undefined, this.evidence);
  }
}

let lastPage: Document | null = null;

async function orderPage(run: ShopRun, number: string): Promise<Document> {
  const url = orderUrl(number);
  let doc = await page(run, url);
  if (doc.querySelector('.csd-encrypted-sensitive') && readOrderPage(doc).boxes.length === 0) {
    await run.pause();
    doc = await page(run, `${url}&disableCsd=no-js`);
  }
  lastPage = doc;
  return doc;
}

function batches(run: ShopRun) {
  let orders: Parameters<ShopRun['send']>[0] = [];
  let keys: string[] = [];
  const flush = async () => {
    if (keys.length > 0) await run.send(orders, keys);
    orders = [];
    keys = [];
  };
  return {
    flush,
    async add(more: typeof orders, moreKeys: string[]) {
      orders.push(...more);
      keys.push(...moreKeys);
      if (orders.length >= BATCH) await flush();
    },
  };
}

// ---- Without the list of charges ----

async function readList(run: ShopRun): Promise<ListedOrder[]> {
  const found = new Map<string, ListedOrder>();
  for (let year = Number(run.to.slice(0, 4)); year >= Number(run.from.slice(0, 4)); year--) {
    for (let n = 1; n <= PAGES_MAX; n++) {
      await run.pause();
      let list = readOrderList(await page(run, listUrl(year, n)));
      if (list.scrambled) {
        await run.pause();
        list = readOrderList(await page(run, listUrl(year, n, true)));
      }
      for (const o of list.orders)
        if (!o.orderedOn || (o.orderedOn >= run.from && o.orderedOn <= run.to))
          found.set(o.number, o);
      await run.progress(0, null);
      const seen = n * LIST_PAGE;
      const older = list.orders.some((o) => o.orderedOn && o.orderedOn < run.from);
      if (older || list.orders.length === 0 || (list.count !== null && seen >= list.count)) break;
    }
  }
  return [...found.values()];
}

async function sendListed(run: ShopRun, listed: readonly ListedOrder[]): Promise<RunSummary> {
  const todo = listed.filter((o) => !run.known.has(o.number));
  const batch = batches(run);
  const unread = new Unread();
  for (const [i, o] of todo.entries()) {
    await run.progress(i, todo.length);
    await run.pause();
    const read = readOrderPage(await orderPage(run, o.number));
    if (read.cancelled) {
      await batch.add([], [o.number]);
      continue;
    }
    const total = read.total ?? o.total;
    const orderedOn = read.orderedOn ?? o.orderedOn;
    // Paid with a gift card, so no card shows it.
    if (total === 0) continue;
    const orders =
      total && total > 0 && orderedOn
        ? chargesToOrders(
            o.number,
            [{ chargedOn: orderedOn, amount: total, orderNumbers: [o.number], label: null }],
            [{ ...read, total }],
          ).map((order) => ({ ...order, shipments: [] }))
        : [];
    if (orders.length > 0) await batch.add(orders, [o.number]);
    else unread.add(i + 1);
  }
  await batch.flush();
  return unread;
}
