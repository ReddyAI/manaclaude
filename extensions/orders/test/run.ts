import type { OrderImportItem } from '@manaclaude/shared';
import type { ShopRun } from '../src/shop';
import type { FakeAnswer, FakeRequest } from './fakes/amazon';

export interface TestRun extends ShopRun {
  sent: OrderImportItem[];
  keys: string[];
  pauses: number;
  known: Set<string>;
  /** Runs the reader again as the next day would: with what is remembered now. */
  again(): void;
}

/** A run against a made-up shop, without the waiting. */
export function testRun(
  shop: { answer(request: FakeRequest): FakeAnswer },
  {
    from = '2026-10-10',
    to = '2026-11-09',
    apiKey,
  }: { from?: string; to?: string; apiKey?: string } = {},
): TestRun {
  const run: TestRun = {
    from,
    to,
    known: new Set(),
    sent: [],
    keys: [],
    pauses: 0,
    async get(url, init) {
      const headers = Object.fromEntries(new Headers(init?.headers));
      if (apiKey) headers['x-api-key'] = apiKey;
      const body = init?.body;
      const answer = shop.answer({
        method: init?.method ?? 'GET',
        url,
        body: body instanceof URLSearchParams ? body.toString() : (body as string | undefined),
        headers,
      });
      return { url: answer.url ?? url, status: answer.status, text: answer.text };
    },
    async pause() {
      run.pauses += 1;
    },
    async progress() {},
    async send(orders, keys) {
      run.sent.push(...orders);
      run.keys.push(...keys);
    },
    again() {
      for (const k of run.keys) run.known.add(k);
      run.sent = [];
      run.keys = [];
    },
  };
  return run;
}

/** Short enough to compare: number, total, day it was charged, and the items as "title: amount". */
export const short = (o: OrderImportItem) => ({
  id: o.externalOrderId,
  day: o.orderedOn,
  total: o.total,
  charged: (o.shipments ?? []).map((s) => `${s.chargedOn} ${s.amount}`),
  items: o.items.map((i) => `${i.quantity === 1 ? '' : `${i.quantity} x `}${i.title}: ${i.amount}`),
});
