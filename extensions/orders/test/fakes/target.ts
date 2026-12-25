import type { FakeAnswer, FakeRequest } from './amazon';

/** A made-up Target: the answers of its API, around invented orders. */

export interface FakeInvoice {
  id: string;
  /** When it was charged, in UTC. */
  at: string;
  amount: number;
  type?: string;
  payments?: { type: string; sub_type?: string; total_charged: number }[];
  lines: { name: string; quantity: number; amount: number }[];
}

export interface FakeOnlineOrder {
  number: string;
  at: string;
  total: number;
  /** null: nothing of it was charged yet. */
  invoices: FakeInvoice[] | null;
}

export interface FakeReceipt {
  id: string;
  /** With Target's own offset: "2026-11-01T19:34:00-05:00". */
  at: string;
  type?: string;
  payments: { payment_type: string; payment_sub_type?: string; amount: string }[];
  lines: { name: string; quantity: number; price: string }[];
}

export const FAKE_KEY = 'fake-page-key';
const dollars = (cents: number) => cents / 100;

export class FakeTarget {
  state: 'ok' | 'signed-out' | 'robot' | 'busy' = 'ok';
  perPage = 10;
  /** Leaves the answer for these addresses without its usual parts. */
  unreadable: RegExp | null = null;
  readonly asked: string[] = [];

  constructor(
    public online: FakeOnlineOrder[],
    public receipts: FakeReceipt[],
  ) {}

  answer(request: FakeRequest): FakeAnswer {
    const url = new URL(request.url);
    this.asked.push(`${request.method} ${url.pathname}${url.search}`);
    if (request.headers?.['x-api-key'] !== FAKE_KEY || this.state === 'signed-out')
      return { status: 401, text: '{"message":"Unauthorized"}' };
    if (this.state === 'busy') return { status: 429, text: '{}' };
    if (this.state === 'robot')
      return { status: 403, text: '<html><body><div id="px-captcha"></div></body></html>' };
    if (this.unreadable?.test(url.pathname)) return { status: 200, text: '{"moved":true}' };
    const data = this.data(url);
    return data === null
      ? { status: 404, text: '{"message":"Not found"}' }
      : { status: 200, text: JSON.stringify(data) };
  }

  private data(url: URL): unknown {
    const n = Number(url.searchParams.get('page_number') ?? 1);
    const part = <T extends { at: string }>(list: T[]) =>
      [...list]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice((n - 1) * this.perPage, n * this.perPage);
    if (url.pathname === '/post_orders/v1/orders/history')
      return {
        total_pages: Math.ceil(this.online.length / this.perPage),
        orders: part(this.online).map((o) => ({
          order_number: o.number,
          order_date: o.at,
          order_type: 'SALE',
          summary: { grand_total: dollars(o.total) },
          packages: [],
        })),
      };
    if (url.pathname === '/guest_order_aggregations/v1/order_history')
      return {
        total_pages: Math.ceil(this.receipts.length / this.perPage),
        orders: part(this.receipts).map((r) => ({
          store_receipt_id: r.id,
          placed_date: r.at,
          order_type: r.type ?? 'Sale',
        })),
      };
    const receipt = /^\/guest_order_aggregations\/v1\/([^/]+)\/store_order_details$/.exec(
      url.pathname,
    )?.[1];
    if (receipt) return this.receipt(decodeURIComponent(receipt));
    const invoice = /^\/post_order_invoices\/v1\/orders\/([^/]+)\/invoices(?:\/([^/]+))?$/.exec(
      url.pathname,
    );
    return invoice ? this.invoice(invoice[1]!, invoice[2]) : null;
  }

  private receipt(id: string): unknown {
    const r = this.receipts.find((x) => x.id === id);
    return r
      ? {
          order_purchase_date: r.at,
          order_lines: r.lines.map((l) => ({
            quantity: l.quantity,
            item: { description: l.name, unit_price: l.price },
          })),
          payment_transactions: r.payments,
        }
      : null;
  }

  private invoice(order: string, id: string | undefined): unknown {
    const o = this.online.find((x) => x.number === order);
    if (!o?.invoices) return null;
    if (!id)
      return {
        invoices: o.invoices.map((i) => ({
          id: i.id,
          type: i.type ?? 'SHIPMENT',
          date: i.at,
          amount: dollars(i.amount),
        })),
      };
    const i = o.invoices.find((x) => x.id === id);
    return i
      ? {
          id: i.id,
          date: i.at,
          total_amount: dollars(i.amount),
          payments: (
            i.payments ?? [{ type: 'CREDITCARD', sub_type: 'VISA', total_charged: i.amount }]
          ).map((p) => ({ ...p, total_charged: dollars(p.total_charged) })),
          lines: i.lines.map((l) => ({
            quantity: l.quantity,
            effective_amount: dollars(l.amount),
            item: { description: l.name },
          })),
        }
      : null;
  }
}
