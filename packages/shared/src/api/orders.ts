/**
 * Shop orders. They come from the Chrome extension (Amazon and Target, see
 * extensions/orders) or from Amazon's own order-history file, read by the app.
 * Both send them to POST /v1/orders/import; the Worker matches each order to a
 * card or bank charge and can split that charge by item. Orders are not part
 * of /v1/dataset.
 */
import type { CurrencyCode, Id, IsoDateTime, LocalDate, MinorUnits } from '../model/common';
import type { Transaction } from '../model/transaction';

export type OrderSource = 'amazon' | 'target';

export const ORDER_SOURCES: readonly OrderSource[] = ['amazon', 'target'];

/**
 * - `matched`: one charge fits (or the person picked one).
 * - `ambiguous`: more than one charge fits; the person picks.
 * - `unmatched`: no charge fits yet (it may arrive with a later sync).
 * - `dismissed`: the person said to leave it.
 * - `applied`: the matched charge is split by item.
 */
export type OrderStatus = 'matched' | 'ambiguous' | 'unmatched' | 'dismissed' | 'applied';

export const ORDER_STATUSES: readonly OrderStatus[] = [
  'matched',
  'ambiguous',
  'unmatched',
  'dismissed',
  'applied',
];

export interface OrderItem {
  title: string;
  quantity: number;
  /** The line's total, positive minor units, in the order's currency. */
  amount: MinorUnits;
  /** The day this item shipped, when the shop says; ties it to one shipment's charge. */
  shippedOn?: LocalDate | null;
}

/** One card charge for part of an order (the shop charges when each package ships). */
export interface OrderShipment {
  chargedOn: LocalDate;
  /** Positive minor units. */
  amount: MinorUnits;
}

export interface Order {
  id: Id;
  source: OrderSource;
  /**
   * The shop's own order number, unique per source. When the card was charged
   * in parts, each charge is an entry of its own, "order number/part" (see
   * `orderNumber`), and `total` is what that charge took.
   */
  externalOrderId: string;
  orderedOn: LocalDate;
  /** What the order cost in all, positive minor units. */
  total: MinorUnits;
  currency: CurrencyCode;
  items: OrderItem[];
  /** Empty when the order was charged once. */
  shipments: OrderShipment[];
  matchedTransactionId: Id | null;
  status: OrderStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** One order as the app or the extension sends it. */
export interface OrderImportItem {
  externalOrderId: string;
  orderedOn: LocalDate;
  total: MinorUnits;
  currency: CurrencyCode;
  items: OrderItem[];
  shipments?: OrderShipment[];
}

/** POST /v1/orders/import. At most 2000 orders per request. */
export interface OrderImportRequest {
  source: OrderSource;
  orders: OrderImportItem[];
}

/**
 * Counts for the orders in this request. A repeat updates and never
 * duplicates; an order that is `applied` or `dismissed` is left as it is and
 * counted in `unchanged`. `matched`, `ambiguous` and `unmatched` are the
 * request's orders after matching.
 */
export interface OrderImportResponse {
  new: number;
  updated: number;
  unchanged: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
}

/**
 * GET /v1/orders?status=&transactionId=&limit=&cursor=: newest order first, 500
 * a page by default (at most 2000). `transactionId` gives the order a charge
 * belongs to. `counts` covers every order found, by status.
 */
export interface OrdersResponse {
  orders: Order[];
  nextCursor: string | null;
  counts: Record<OrderStatus, number>;
}

/**
 * GET /v1/orders/key: the key the Chrome extension sends orders with. It can
 * only call POST /v1/orders/import. The Worker keeps a hash of it, so it is
 * shown once, when it's made.
 */
export interface OrderKey {
  createdAt: IsoDateTime;
  /** The last time orders arrived with it. */
  lastUsedAt: IsoDateTime | null;
}

export interface OrderKeyResponse {
  key: OrderKey | null;
}

/** POST /v1/orders/key makes a new one; an earlier one stops working. */
export interface OrderKeyCreateResponse extends OrderKeyResponse {
  key: OrderKey;
  token: string;
}

/** Keys start with this, so the Worker tells them from the app's token. */
export const ORDER_KEY_PREFIX = 'pbo_';

/** POST /v1/orders/:id/match */
export interface OrderMatchRequest {
  transactionId: Id;
}

/** POST /v1/orders/:id/match and /dismiss */
export interface OrderResponse {
  order: Order;
}

/**
 * POST /v1/orders/:id/apply: splits the matched charge into one line per item
 * (tax, shipping and discounts spread over the items in proportion). 409 when
 * the charge is already split. Undo with DELETE /v1/transactions/:id/split.
 */
export interface OrderApplyResponse {
  order: Order;
  parent: Transaction;
  children: Transaction[];
}
