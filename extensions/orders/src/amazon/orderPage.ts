import type { LocalDate } from '@manaclaude/shared';
import { all, centsOf, dateOf, first, textOf } from '../read';
import { tidyTitle } from '../shop';

/** One order's own page: what was in it, in which parcel, and what it cost. */
export const orderUrl = (number: string) =>
  number.startsWith('D')
    ? `https://www.amazon.com/gp/digital/your-account/order-summary.html?orderID=${number}`
    : `https://www.amazon.com/gp/your-account/order-details?orderID=${number}`;

export interface PageItem {
  title: string;
  quantity: number;
  /** All of this line, before tax and shipping. null when the page has no price for it. */
  amount: number | null;
}

export interface AmazonOrderPage {
  orderedOn: LocalDate | null;
  /** What the order took from the cards in all: gift cards are off already. */
  total: number | null;
  subtotal: number | null;
  cancelled: boolean;
  /** The items by parcel. One group when the page doesn't say. */
  boxes: PageItem[][];
}

const TITLES = [
  "[data-component='itemTitle']",
  '.yohtmlc-item a',
  '.yohtmlc-product-title',
  'div.a-column.a-span10 > a',
  'div.a-column.a-span10 > span',
  '.yo-enhanced-title a',
];
const ITEMS = [
  "[data-component='purchasedItems'] .a-fixed-left-grid",
  '.yohtmlc-item',
  '.item-box, .yo-enhanced-flex-card, .yo-enhanced-card',
];
const BOXES = [
  "[data-component='orderCard'] [data-component='shipments'] .a-box",
  'div.shipment',
  'div.delivery-box',
];
const PRICES = [
  "[data-component='unitPrice'] .a-text-price span:not(.a-offscreen)",
  "[data-component='unitPrice'] .a-offscreen",
  "[data-component='unitPrice']",
  '.a-color-price',
];
const QUANTITIES = ['.od-item-view-qty', 'span.item-view-qty', 'span.product-image__qty'];

export function readOrderPage(doc: Document): AmazonOrderPage {
  const root =
    first(doc, ['div#orderDetails', 'div#ordersContainer', 'div#odp-main-section']) ?? doc.body;
  const boxes = all(root, BOXES)
    .filter((box) => !cancelledIn(box, 'h4.od-status-message'))
    .map(itemsIn)
    .filter((items) => items.length > 0);
  if (boxes.length === 0) {
    const items = itemsIn(root);
    const linked = items.length > 0 ? items : linkedProducts(root);
    if (linked.length > 0) boxes.push(linked);
  }
  return {
    orderedOn: orderDay(root),
    ...totals(root),
    cancelled: boxes.length === 0 && cancelledIn(root, 'h4.a-alert-heading, h4.od-status-message'),
    boxes,
  };
}

function cancelledIn(root: Element, selector: string): boolean {
  return [...root.querySelectorAll(selector)].some((el) => /cancel?led/i.test(textOf(el)));
}

function itemsIn(root: Element): PageItem[] {
  const items: PageItem[] = [];
  for (const el of all(root, ITEMS)) {
    const title = tidyTitle(
      textOf(first(el, TITLES)) || (el.querySelector('img[alt]')?.getAttribute('alt') ?? ''),
    );
    if (!title) continue;
    const quantity = Math.max(1, Number(/^\d{1,4}$/.exec(textOf(first(el, QUANTITIES)))?.[0] ?? 1));
    const price = centsOf(textOf(first(el, PRICES)));
    items.push({ title, quantity, amount: price === null ? null : Math.abs(price) * quantity });
  }
  return items;
}

/** Around an order Amazon shows more products, to buy next. */
const SHOP_WINDOW =
  "header, footer, nav, [id^='nav'], [id*='rhf'], [id*='sims'], [class*='carousel'], [data-component*='ecommend']";
/** More links than this are a page of something else. */
const LINKED_MAX = 25;

/** Films, books and groceries have pages of their own: the names there are links to the product. */
function linkedProducts(root: Element): PageItem[] {
  const byProduct = new Map<string, PageItem>();
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (a.closest(SHOP_WINDOW)) continue;
    const product = /\/(?:dp|gp\/product|gp\/video\/detail|product)\/([A-Z0-9]{10})\b/.exec(
      a.getAttribute('href') ?? '',
    )?.[1];
    const title = tidyTitle(textOf(a));
    if (product && title.length > 3 && !byProduct.has(product))
      byProduct.set(product, { title, quantity: 1, amount: null });
  }
  return byProduct.size <= LINKED_MAX ? [...byProduct.values()] : [];
}

function orderDay(root: Element): LocalDate | null {
  for (const selector of [
    "[data-component='orderDate']",
    'span.order-date-invoice-item',
    "[data-component='briefOrderInfo'] div.a-column",
  ])
    for (const el of root.querySelectorAll(selector)) {
      const date = dateOf(textOf(el));
      if (date) return date;
    }
  return dateOf(
    /(?:order placed|ordered on|digital order:?)\s*([^#]{0,40})/i.exec(textOf(root))?.[1] ?? '',
  );
}

function totals(root: Element): Pick<AmazonOrderPage, 'total' | 'subtotal'> {
  let total: number | null = null;
  let subtotal: number | null = null;
  for (const row of all(root, [
    "[data-component='orderSubtotals'] div.a-row",
    'div#od-subtotals div.a-row',
    "[data-component='chargeSummary'] div.od-line-item-row",
  ])) {
    const value = row.querySelector('div.a-span-last');
    if (!value) continue;
    const cents = centsOf(textOf(value));
    const label = textOf(row).toLowerCase();
    if (cents === null) continue;
    if (/grand total|total for this order/.test(label)) total = cents;
    else if (/subtotal/.test(label)) subtotal = cents;
  }
  return { total, subtotal };
}
