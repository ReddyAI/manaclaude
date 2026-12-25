import type { Id, LocalDate, MinorUnits } from '../model/common';
import type { Merchant, SplitLineInput, Transaction } from '../model/transaction';
import { addDays } from '../dates/dates';
import type { Order, OrderItem, OrderShipment, OrderSource } from '../api/orders';

/** A charge can post on the order day or up to this many days after it. */
export const ORDER_MATCH_DAYS = 7;
/** The shop's day for a charge can be this many days after the bank's. */
const EARLY_DAYS = 2;

/**
 * How banks write each shop. Amazon: "AMAZON MKTPL*AB12", "AMZN Mktp US",
 * "Amazon.com", "AMZ*Store", "Prime Video *AB12", "Kindle Svcs*AB12", "Audible".
 * Target: "TARGET 00012345", "TARGET.COM *", "TARGET T-1234".
 */
const SHOP_TEXT: Record<OrderSource, RegExp> = {
  amazon: /amazon|amzn|\bamz\s*\*|\bprime video\b|\bkindle\b|\baudible\b/i,
  target: /\btarget\b/i,
};

export const SHOP_NAME: Record<OrderSource, string> = { amazon: 'Amazon', target: 'Target' };

/** Whether bank text looks like a charge from this shop. */
export function looksLikeShop(source: OrderSource, text: string | null | undefined): boolean {
  return !!text && SHOP_TEXT[source].test(text);
}

export function looksLikeAmazon(text: string | null | undefined): boolean {
  return looksLikeShop('amazon', text);
}

/** The shop's order number without the part: "113-1/2582" is a charge of order "113-1". */
export function orderNumber(externalOrderId: string): string {
  const slash = externalOrderId.indexOf('/');
  return slash < 0 ? externalOrderId : externalOrderId.slice(0, slash);
}

export type OrderToMatch = Pick<Order, 'orderedOn' | 'total' | 'currency' | 'shipments'> & {
  /** Amazon when it isn't given. */
  source?: OrderSource;
};

/** The first and last day a charge for this order can be dated. */
export function orderWindow(order: Pick<Order, 'orderedOn' | 'shipments'>): {
  from: LocalDate;
  to: LocalDate;
} {
  let to = addDays(order.orderedOn, ORDER_MATCH_DAYS);
  for (const s of order.shipments) {
    const last = addDays(s.chargedOn, ORDER_MATCH_DAYS);
    if (last > to) to = last;
  }
  return { from: order.orderedOn, to };
}

export interface OrderCandidateOptions {
  /** Merchant names by id, so a cleaned-up "Amazon" merchant counts too. */
  merchants?: ReadonlyMap<Id, Pick<Merchant, 'name'>>;
  /** Transactions another order already holds. */
  taken?: ReadonlySet<Id>;
}

/**
 * The charges that could be this order: money out of an account, not a split
 * line, in the order's currency, whose name, bank text or merchant looks like
 * the shop. Either for exactly the order's total, on the order day or up to
 * seven days after, or for exactly what the shop says it charged, around that
 * day (an order can ship, and be charged, weeks later). Closest date first.
 * The app and the Worker use this same function.
 */
export function orderCandidates(
  order: OrderToMatch,
  transactions: readonly Transaction[],
  opts: OrderCandidateOptions = {},
): Transaction[] {
  const source = order.source ?? 'amazon';
  const window = orderWindow(order);
  const last = addDays(order.orderedOn, ORDER_MATCH_DAYS);
  const charges = order.shipments.map((s) => ({
    amount: s.amount,
    from: addDays(s.chargedOn, -EARLY_DAYS),
    to: addDays(s.chargedOn, ORDER_MATCH_DAYS),
  }));
  const fits = (amount: MinorUnits, date: LocalDate) =>
    (date <= last && (amount === order.total || charges.some((c) => c.amount === amount))) ||
    charges.some((c) => c.amount === amount && date >= c.from && date <= c.to);
  const ofShop = (text: string | null | undefined) => looksLikeShop(source, text);
  return transactions
    .filter(
      (t) =>
        t.amount < 0 &&
        !t.splitParentId &&
        t.currency === order.currency &&
        t.date >= window.from &&
        t.date <= window.to &&
        fits(-t.amount, t.date) &&
        !opts.taken?.has(t.id) &&
        (ofShop(t.name) ||
          ofShop(t.rawName) ||
          ofShop(t.merchantId ? opts.merchants?.get(t.merchantId)?.name : null)),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/**
 * The items a charge paid for: the shipment's items when the charge is one
 * shipment's amount and the items say when they shipped, otherwise all of them.
 */
export function itemsForCharge(
  order: Pick<Order, 'total' | 'items' | 'shipments'>,
  charged: MinorUnits,
): OrderItem[] {
  if (charged === order.total || order.shipments.length === 0) return order.items;
  const shipment: OrderShipment | undefined = order.shipments.find((s) => s.amount === charged);
  if (!shipment) return order.items;
  const shipped = order.items.filter((i) => i.shippedOn === shipment.chargedOn);
  return shipped.length > 0 ? shipped : order.items;
}

/**
 * Split lines for a charge of `charged` (positive minor units) over `items`:
 * each line is the item's amount plus its share of the difference (tax,
 * shipping, discounts), shared in proportion to the item amounts, with the
 * rounding remainder on the largest item. Items left at zero are dropped.
 * Lines carry the parent's sign (negative, money out) and the item title as
 * name and note.
 */
export function orderSplitLines(
  items: readonly OrderItem[],
  charged: MinorUnits,
  categoryId: Id | null,
): SplitLineInput[] {
  const sum = items.reduce((s, i) => s + i.amount, 0);
  const weights = sum > 0 ? items.map((i) => i.amount) : items.map(() => 1);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const base = sum > 0 ? items.map((i) => i.amount) : items.map(() => 0);
  const diff = charged - base.reduce((a, b) => a + b, 0);
  const shares = weights.map((w) => Math.trunc((diff * w) / weightSum));
  const left = diff - shares.reduce((a, b) => a + b, 0);
  let largest = 0;
  weights.forEach((w, i) => {
    if (w > weights[largest]!) largest = i;
  });
  if (shares.length > 0) shares[largest]! += left;
  const lines: SplitLineInput[] = [];
  items.forEach((item, i) => {
    const amount = base[i]! + shares[i]!;
    if (amount === 0) return;
    const title = itemTitle(item);
    lines.push({ amount: -amount, categoryId, name: title, notes: title });
  });
  return lines;
}

function itemTitle(item: OrderItem): string {
  const title = item.title.trim().slice(0, 200);
  return item.quantity > 1 ? `${title} (x${item.quantity})` : title;
}

/** Newest order first: by order date, then id. */
export function newestOrderFirst(a: Pick<Order, 'orderedOn' | 'id'>, b: typeof a): number {
  return b.orderedOn.localeCompare(a.orderedOn) || b.id.localeCompare(a.id);
}
