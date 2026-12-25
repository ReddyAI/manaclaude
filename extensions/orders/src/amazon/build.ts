import type { LocalDate, OrderImportItem, OrderItem } from '@manaclaude/shared';
import { CURRENCY, partIds, tidyTitle } from '../shop';
import type { AmazonCharge } from './charges';
import type { AmazonOrderPage, PageItem } from './orderPage';

/** Two amounts that are close enough to be the same parcel: tax is only shared out by guess. */
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(200, b * 0.15);

/** Prices for all items: what the subtotal leaves is shared by those the page has none for. */
export function priced(items: readonly PageItem[], subtotal: number | null): OrderItem[] {
  const missing = items.filter((i) => i.amount === null).length;
  const known = items.reduce((sum, i) => sum + (i.amount ?? 0), 0);
  const left = Math.max(0, (subtotal ?? known) - known);
  return items.map((i) => ({
    title: i.title,
    quantity: i.quantity,
    amount: i.amount ?? Math.floor(left / missing),
  }));
}

/**
 * One entry for every card charge of an order. A charge for the whole order
 * keeps the order's own number, as Amazon's order file has it. When Amazon
 * charged in parts it doesn't say which parcel a charge paid for: parcels and
 * charges are put together by size when they fit, otherwise every item takes
 * its share of each charge, so the sums per category stay right.
 */
export function chargesToOrders(
  number: string,
  charges: readonly AmazonCharge[],
  pages: readonly AmazonOrderPage[],
): OrderImportItem[] {
  const boxes = pages.flatMap((p) => p.boxes);
  const subtotals = pages.map((p) => p.subtotal);
  const subtotal = subtotals.some((s) => s === null)
    ? null
    : subtotals.reduce<number>((a, s) => a + s!, 0);
  const everything = priced(boxes.flat(), subtotal);
  if (everything.length === 0) return [];
  const charged = charges.reduce((sum, c) => sum + c.amount, 0);
  const totals = pages.map((p) => p.total);
  const total = totals.some((t) => t === null) ? null : totals.reduce<number>((a, t) => a + t!, 0);
  const orderedOn = firstDay([
    ...pages.map((p) => p.orderedOn),
    ...charges.map((c) => c.chargedOn),
  ]);
  const whole = charges.length === 1 && (total === null || total === charged);
  const ids = whole
    ? [number]
    : partIds(
        number,
        charges.map((c) => c.amount),
      );
  const items = whole ? [everything] : itemsPerCharge(charges, boxes, everything, total ?? charged);
  return charges.map((c, i) => ({
    externalOrderId: ids[i]!,
    orderedOn,
    total: c.amount,
    currency: CURRENCY,
    items: items[i]!,
    shipments: [{ chargedOn: c.chargedOn, amount: c.amount }],
  }));
}

function firstDay(days: readonly (LocalDate | null)[]): LocalDate {
  return days.filter((d) => d !== null).reduce((a, b) => (b < a ? b : a));
}

function itemsPerCharge(
  charges: readonly AmazonCharge[],
  boxes: readonly PageItem[][],
  everything: readonly OrderItem[],
  total: number,
): OrderItem[][] {
  const goods = everything.reduce((sum, i) => sum + i.amount, 0);
  if (goods > 0) {
    // What each parcel should have cost with its share of tax and shipping.
    let at = 0;
    const parcels = boxes.map((box) => {
      const items = everything.slice(at, (at += box.length));
      return { items, cost: (items.reduce((s, i) => s + i.amount, 0) * total) / goods };
    });
    const paired = pair(charges, parcels);
    if (paired) return paired;
  }
  return charges.map((c) => {
    const share = c.amount / total;
    // The whole price for one charge of the order would count its items twice.
    if (share >= 1) return [...everything];
    return everything.map((i) => ({
      ...i,
      title: tidyTitle(`${i.title} (part)`),
      amount: Math.round(i.amount * share),
    }));
  });
}

/** Largest with largest. Only when every charge finds its parcel; charges may still be missing some. */
function pair(
  charges: readonly AmazonCharge[],
  parcels: readonly { items: OrderItem[]; cost: number }[],
): OrderItem[][] | null {
  if (parcels.length < charges.length || parcels.length < 2) return null;
  const left = [...parcels];
  const out: OrderItem[][] = [];
  const bySize = charges
    .map((c, i) => ({ amount: c.amount, i }))
    .sort((a, b) => b.amount - a.amount);
  for (const { amount, i } of bySize) {
    const fits = left.filter((p) => near(p.cost, amount));
    // Parcels of about the same price can't be told apart unless every one of them is charged.
    if (fits.length === 0 || (fits.length > 1 && parcels.length !== charges.length)) return null;
    const best = fits.reduce((a, b) =>
      Math.abs(b.cost - amount) < Math.abs(a.cost - amount) ? b : a,
    );
    left.splice(left.indexOf(best), 1);
    out[i] = best.items;
  }
  return out;
}
