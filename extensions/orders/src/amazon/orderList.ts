import type { LocalDate } from '@manaclaude/shared';
import { all, centsOf, dateOf, first, textOf } from '../read';
import { Problem } from '../shop';
import { orderNumberIn } from './charges';

/** The order history, read when the list of card charges can't be. */
export const LIST_PAGE = 10;

export function listUrl(year: number, page: number, readable = false): string {
  const start = (page - 1) * LIST_PAGE;
  return (
    `https://www.amazon.com/your-orders/orders?timeFilter=year-${year}&page=${page}&startIndex=${start}` +
    (readable ? '&disableCsd=no-js' : '')
  );
}

export interface ListedOrder {
  number: string;
  orderedOn: LocalDate | null;
  total: number | null;
}

export interface OrderList {
  orders: ListedOrder[];
  /** The cards came scrambled for the page's own script; the page has a plain version. */
  scrambled: boolean;
  /** Orders in the whole period, when the page says. */
  count: number | null;
}

export function readOrderList(doc: Document): OrderList {
  const count = /\d[\d,]*/.exec(
    textOf(first(doc, ['.js-yo-container span.num-orders', 'span.num-orders'])),
  )?.[0];
  const cards = all(doc, ['div.order-card', 'div.order']);
  const orders: ListedOrder[] = [];
  let scrambled = false;
  for (const card of cards) {
    const number = orderNumberIn(
      textOf(
        first(card, [
          "[data-component='orderId']",
          ".yohtmlc-order-id bdi[dir='ltr'], .yohtmlc-order-id span[dir='ltr']",
          "bdi[dir='ltr'], span[dir='ltr']",
        ]),
      ),
    );
    if (!number) {
      if (card.querySelector('div.csd-encrypted-sensitive')) scrambled = true;
      continue;
    }
    orders.push({
      number,
      orderedOn: cardDay(card),
      total: centsOf(
        textOf(
          first(card, [
            'div.yohtmlc-order-total span.value',
            'div.order-header div.a-column.a-span2',
          ]),
        ),
      ),
    });
  }
  const total = count === undefined ? null : Number(count.replaceAll(',', ''));
  if (orders.length === 0 && !scrambled && (total === null || cards.length > 0))
    throw new Problem('changed', undefined, doc);
  return { orders, scrambled, count: total };
}

function cardDay(card: Element): LocalDate | null {
  for (const el of card.querySelectorAll(
    "[data-component='orderDate'], span.order-date-invoice-item, .order-header .a-column, .a-span3",
  )) {
    const date = dateOf(textOf(el));
    if (date) return date;
  }
  return null;
}
