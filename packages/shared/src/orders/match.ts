import type { Id, MinorUnits } from '../model/common';
import type { Merchant, SplitLineInput, Transaction } from '../model/transaction';
import { addDays } from '../dates/dates';
import type { Order, OrderItem, OrderShipment } from '../api/orders';

/** A charge can post on the order day or up to this many days after it. */
export const ORDER_MATCH_DAYS = 7;

const AMAZON = /amazon|amzn|\bamz\s*\*/i;

/** Bank text such as "AMAZON MKTPL*AB12", "AMZN Mktp US", "Amazon.com", "AMZ*Store". */
export function looksLikeAmazon(text: string | null | undefined): boolean {
  return !!text && AMAZON.test(text);
}

export type OrderToMatch = Pick<Order, 'orderedOn' | 'total' | 'currency' | 'shipments'>;

export interface OrderCandidateOptions {
  /** Merchant names by id, so a cleaned-up "Amazon" merchant counts too. */
  merchants?: ReadonlyMap<Id, Pick<Merchant, 'name'>>;
  /** Transactions another order already holds. */
  taken?: ReadonlySet<Id>;
}

/**
 * The charges that could be this order: money out of an account, not a split
 * line, in the order's currency, whose name, bank text or merchant looks like
 * Amazon, for exactly the order total or exactly one shipment's charge, dated
 * on the order day or up to seven days after. Closest date first. The app and
 * the Worker use this same function.
 */
export function orderCandidates(
  order: OrderToMatch,
  transactions: readonly Transaction[],
  opts: OrderCandidateOptions = {},
): Transaction[] {
  const last = addDays(order.orderedOn, ORDER_MATCH_DAYS);
  const amounts = new Set<MinorUnits>([order.total, ...order.shipments.map((s) => s.amount)]);
  return transactions
    .filter(
      (t) =>
        t.amount < 0 &&
        !t.splitParentId &&
        t.currency === order.currency &&
        amounts.has(-t.amount) &&
        t.date >= order.orderedOn &&
        t.date <= last &&
        !opts.taken?.has(t.id) &&
        (looksLikeAmazon(t.name) ||
          looksLikeAmazon(t.rawName) ||
          looksLikeAmazon(t.merchantId ? opts.merchants?.get(t.merchantId)?.name : null)),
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
