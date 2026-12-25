import type { LocalDate, OrderImportItem, OrderItem } from '@manaclaude/shared';
import { dayOf } from '../read';
import { CURRENCY, Problem, tidyTitle } from '../shop';

/**
 * Target's order pages get their facts from its own API, with the person's
 * sign-in. Lists are newest first. An online order is charged once for every
 * package, which Target calls an invoice; a purchase in a store is one receipt.
 */
const API = 'https://api.target.com';
export const PAGE_SIZE = 10;

export const onlineUrl = (page: number) =>
  `${API}/post_orders/v1/orders/history?page_number=${page}&page_size=${PAGE_SIZE}&order_purchase_type=ONLINE`;
export const storeUrl = (page: number) =>
  `${API}/guest_order_aggregations/v1/order_history?page_number=${page}&page_size=${PAGE_SIZE}&order_purchase_type=STORE&pending_order=true&shipt_status=true`;
export const invoicesUrl = (order: string) =>
  `${API}/post_order_invoices/v1/orders/${encodeURIComponent(order)}/invoices`;
export const invoiceUrl = (order: string, invoice: string) =>
  `${invoicesUrl(order)}/${encodeURIComponent(invoice)}`;
export const receiptUrl = (receipt: string) =>
  `${API}/guest_order_aggregations/v1/${encodeURIComponent(receipt)}/store_order_details?subscription=false`;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** 64.18 or "64.18" in cents. Target writes amounts both ways, and leaves some empty. */
export function cents(v: unknown): number {
  const n = typeof v === 'number' ? v : Number.parseFloat(str(v));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

const changed = (answer: Json) => new Problem('changed', undefined, answer);

export function parseAnswer(text: string): Json {
  try {
    const json: unknown = JSON.parse(text);
    if (json && typeof json === 'object') return json as Json;
  } catch {
    // Handled below.
  }
  throw new Problem('changed');
}

export interface ListedOrder {
  id: string;
  day: LocalDate;
  /** Everything it cost; its invoices add up to this once all of it was charged. */
  total: number;
}

export interface OrderPage {
  orders: ListedOrder[];
  /** The oldest day on the page, orders that are left out included. */
  oldest: LocalDate | null;
  pages: number;
}

function readPage(answer: Json, id: string, day: string): OrderPage {
  if (!Array.isArray(answer.orders)) throw changed(answer);
  const orders: ListedOrder[] = [];
  let oldest: LocalDate | null = null;
  for (const o of list(answer.orders)) {
    const date = dayOf(str(o[day]));
    if (!date || !str(o[id])) continue;
    if (!oldest || date < oldest) oldest = date;
    if (/return/i.test(str(o.order_type))) continue;
    orders.push({ id: str(o[id]), day: date, total: cents(obj(o.summary).grand_total) });
  }
  if (answer.orders.length > 0 && !oldest) throw changed(answer);
  return { orders, oldest, pages: Number(answer.total_pages) || 1 };
}

export const readOnlinePage = (answer: Json) => readPage(answer, 'order_number', 'order_date');
export const readStorePage = (answer: Json) => readPage(answer, 'store_receipt_id', 'placed_date');

/** The invoices that are charges; refunds are left out. */
export function readInvoices(answer: Json): { id: string; amount: number }[] {
  if (!Array.isArray(answer.invoices)) throw changed(answer);
  return list(answer.invoices)
    .filter((i) => str(i.type).toUpperCase() === 'SHIPMENT' && str(i.id))
    .map((i) => ({ id: str(i.id), amount: cents(i.amount) }));
}

/** Gift cards, coupons, cash and bookkeeping entries are listed as payments, but no card pays them. */
const NOT_A_CARD = /gift|cash|coupon|adjustment|ebt|snap/i;

function cardPayments(payments: unknown, amount: string, type: string, subType: string): number[] {
  return list(payments)
    .filter((p) => !NOT_A_CARD.test(`${str(p[type])} ${str(p[subType])}`))
    .map((p) => cents(p[amount]))
    .filter((n) => n > 0);
}

/** Target's names are written for a web page: "Good &#38; Gather&#8482;". */
export function plainName(name: string): string {
  const text = new DOMParser().parseFromString(name, 'text/html').body.textContent ?? '';
  return tidyTitle(text.replace(/[\u2122\u00ae]/g, ''));
}

const quantityOf = (line: Json) =>
  Math.max(1, Math.round(Number(line.quantity ?? line.original_quantity ?? 1)) || 1);

function itemsOf(lines: readonly Json[], amountOf: (line: Json) => number): OrderItem[] {
  const items: OrderItem[] = [];
  for (const line of lines) {
    const amount = amountOf(line);
    if (amount <= 0) continue;
    const raw = str(obj(line.item).description);
    const title = /^paper_bag$/i.test(raw) ? 'Paper bag' : plainName(raw) || 'Target item';
    items.push({ title, quantity: quantityOf(line), amount });
  }
  return items;
}

/** One entry for each card payment: every one of them is a line on the statement. */
function entries(
  id: string,
  orderedOn: LocalDate,
  chargedOn: LocalDate,
  payments: readonly number[],
  items: OrderItem[],
): OrderImportItem[] {
  const all = items.length > 0 ? items : [{ title: 'Target order', quantity: 1, amount: 0 }];
  const paid = payments.reduce((a, b) => a + b, 0);
  // "912/62", "912/62-2" for an invoice; "6000-1/1", "6000-1/2" for a receipt with two cards.
  const partId = (i: number) =>
    id.includes('/') ? (i === 0 ? id : `${id}-${i + 1}`) : `${id}/${i + 1}`;
  return payments.map((amount, i) => ({
    externalOrderId: payments.length === 1 ? id : partId(i),
    orderedOn: orderedOn < chargedOn ? orderedOn : chargedOn,
    total: amount,
    currency: CURRENCY,
    // Two cards for one receipt: each paid its share of everything.
    items:
      payments.length === 1
        ? all
        : all.map((item) => ({
            ...item,
            title: tidyTitle(`${item.title} (part)`),
            amount: Math.round((item.amount * amount) / paid),
          })),
    shipments: [{ chargedOn, amount }],
  }));
}

/** One invoice of an online order. Its lines have their tax and discounts in them. */
export function readInvoice(order: ListedOrder, invoice: string, answer: Json): OrderImportItem[] {
  const chargedOn = dayOf(str(answer.date));
  if (!chargedOn) throw changed(answer);
  return entries(
    `${order.id}/${invoice}`,
    order.day,
    chargedOn,
    cardPayments(answer.payments, 'total_charged', 'type', 'sub_type'),
    itemsOf(list(answer.lines), (l) => cents(l.effective_amount ?? l.amount)),
  );
}

/** A receipt from a store. */
export function readReceipt(receipt: ListedOrder, answer: Json): OrderImportItem[] {
  const day = dayOf(str(answer.order_purchase_date)) ?? receipt.day;
  if (!Array.isArray(answer.order_lines)) throw changed(answer);
  return entries(
    receipt.id,
    day,
    day,
    cardPayments(answer.payment_transactions, 'amount', 'payment_type', 'payment_sub_type'),
    itemsOf(list(answer.order_lines), (l) => cents(obj(l.item).unit_price) * quantityOf(l)),
  );
}
