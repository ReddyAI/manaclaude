import {
  itemsForCharge,
  type Id,
  type Order,
  type OrderImportResponse,
  type OrderStatus,
  type Transaction,
} from '@manaclaude/shared';
import { useSyncExternalStore } from 'react';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import {
  getBackendConfig,
  isBackendReady,
  subscribeBackendConfig,
} from '../../data/backend/config';
import { appendPage } from '../../data/backend/paging';
import { mergeTransactions, scheduleRefresh } from '../../data/backend/sync';
import { getFinance } from '../../data/store';
import { parseAmazonOrders } from './amazonCsv';
import {
  applyOrder,
  dismissOrder,
  importOrders,
  listOrders,
  matchOrder,
  ordersOfCharge,
} from './ordersApi';

/**
 * The Worker's shop orders, shared by the Orders screen and the transaction
 * sheet. Kept in memory only and dropped when the backend changes (like
 * vaultStore). Writes change the list only after the Worker confirmed.
 */
export interface ImportSummary extends OrderImportResponse {
  /** Orders read from the file and sent. */
  orders: number;
  /** Item rows in the file. */
  rows: number;
  /** Rows left out (cancelled, or no date or amount). */
  skipped: number;
}

export interface OrdersState {
  /** null until a list has arrived from this backend. */
  orders: Order[] | null;
  counts: Record<OrderStatus, number> | null;
  loading: boolean;
  error: string | null;
  nextCursor: string | null;
  loadingMore: boolean;
  /** Set while a file is being sent. */
  importing: { sent: number; total: number } | null;
  result: ImportSummary | null;
  importError: string | null;
  /** The order a match, dismiss or split is on its way for. */
  busyId: string | null;
  actionError: string | null;
  /** The order it went wrong for. */
  failedId: string | null;
  /** Set while matched charges are split one after the other. */
  splitting: { done: number; total: number; stopping: boolean } | null;
  /** Orders looked up for a single charge, by the charge's id: the list may not reach back to them. */
  byCharge: Readonly<Record<Id, Order>>;
}

const EMPTY: OrdersState = {
  orders: null,
  counts: null,
  loading: false,
  error: null,
  nextCursor: null,
  loadingMore: false,
  importing: null,
  result: null,
  importError: null,
  busyId: null,
  actionError: null,
  failedId: null,
  splitting: null,
  byCharge: {},
};

type Listener = () => void;
let state: OrdersState = EMPTY;
let scope = '';
let inFlight: Promise<void> | null = null;
const listeners = new Set<Listener>();
let watching = false;

function set(patch: Partial<OrdersState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function follow(): void {
  const current = getBackendConfig().scope;
  if (current === scope) return;
  scope = current;
  inFlight = null;
  state = EMPTY;
  for (const l of listeners) l();
}

function watch(): void {
  if (watching) return;
  watching = true;
  subscribeBackendConfig(follow);
}

/** Loads the first page. Calls made while one is on its way share it, unless `fresh`. */
export function loadOrders(opts: { fresh?: boolean } = {}): Promise<void> {
  watch();
  follow();
  if (!isBackendReady()) return Promise.resolve();
  if (inFlight && !opts.fresh) return inFlight;
  const asked = scope;
  set({ loading: true, error: null });
  const run: Promise<void> = listOrders()
    .then(
      (r) => {
        if (asked !== scope || inFlight !== run) return;
        set({
          orders: r.orders,
          counts: r.counts,
          nextCursor: r.nextCursor,
          loading: false,
          byCharge: {},
        });
      },
      (e: unknown) => {
        if (asked !== scope || inFlight !== run || isSuperseded(e)) return;
        set({ loading: false, error: errorText(e) });
      },
    )
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}

/** Finds the order one charge belongs to, for the charge's own page, which is complete without it. */
export async function loadOrderOf(transactionId: Id): Promise<void> {
  watch();
  follow();
  if (!isBackendReady()) return;
  const asked = scope;
  try {
    const { orders } = await ordersOfCharge(transactionId);
    if (asked !== scope) return;
    const found = orderForTransaction(orders, transactionId);
    const byCharge = { ...state.byCharge };
    if (found) byCharge[transactionId] = found;
    else delete byCharge[transactionId];
    set({ byCharge });
  } catch {
    // What is shown stays as it is.
  }
}

/** Adds the next older page. Does nothing on the last page. */
export async function loadMoreOrders(): Promise<void> {
  follow();
  const cursor = state.nextCursor;
  if (!cursor || state.loadingMore || inFlight) return;
  const asked = scope;
  set({ loadingMore: true, error: null });
  try {
    const r = await listOrders(cursor);
    if (asked !== scope) return;
    set({
      orders: appendPage(state.orders ?? [], r.orders),
      counts: r.counts,
      nextCursor: r.nextCursor,
      loadingMore: false,
    });
  } catch (e) {
    if (asked !== scope || isSuperseded(e)) return;
    set({ loadingMore: false, error: errorText(e) });
  }
}

/** Reads Amazon's order file, sends its orders, then loads the list again. */
export async function importOrderFile(text: string): Promise<void> {
  watch();
  follow();
  const parsed = parseAmazonOrders(text);
  if (parsed.error) {
    set({ importError: parsed.error, result: null });
    return;
  }
  const asked = scope;
  set({ importing: { sent: 0, total: parsed.orders.length }, importError: null, result: null });
  try {
    const counts = await importOrders(parsed.orders, (sent) => {
      if (asked === scope) set({ importing: { sent, total: parsed.orders.length } });
    });
    if (asked !== scope) return;
    set({
      importing: null,
      result: {
        ...counts,
        orders: parsed.orders.length,
        rows: parsed.rows,
        skipped: parsed.skipped,
      },
    });
    await loadOrders({ fresh: true });
  } catch (e) {
    if (asked !== scope || isSuperseded(e)) return;
    set({ importing: null, importError: errorText(e) });
  }
}

/** Puts the Worker's answer for one order into the list and moves its count. */
function replace(order: Order): void {
  const old = state.orders?.find((o) => o.id === order.id);
  const counts = state.counts ? { ...state.counts } : null;
  if (counts && old && old.status !== order.status) {
    counts[old.status] = Math.max(0, counts[old.status] - 1);
    counts[order.status] += 1;
  }
  const byCharge = Object.fromEntries(
    Object.entries(state.byCharge).filter(([, o]) => o.id !== order.id),
  );
  if (holdsCharge(order)) byCharge[order.matchedTransactionId!] = order;
  set({
    orders: state.orders?.map((o) => (o.id === order.id ? order : o)) ?? null,
    counts,
    byCharge,
  });
}

async function act(id: string, call: () => Promise<Order>): Promise<boolean> {
  follow();
  const asked = scope;
  set({ busyId: id, actionError: null, failedId: null });
  try {
    const order = await call();
    if (asked !== scope) return false;
    replace(order);
    set({ busyId: null });
    return true;
  } catch (e) {
    if (asked !== scope || isSuperseded(e)) return false;
    set({ busyId: null, actionError: errorText(e), failedId: id });
    return false;
  }
}

/** The person picks the charge for an order. */
export function matchOrderTo(id: string, transactionId: string): Promise<boolean> {
  return act(id, () => matchOrder(id, transactionId));
}

export function dismissOrderById(id: string): Promise<boolean> {
  return act(id, () => dismissOrder(id));
}

/** Splits the matched charge by item and shows its lines. */
async function split(id: string): Promise<Order> {
  const asked = scope;
  const { order, parent, children } = await applyOrder(id);
  if (asked === scope) mergeTransactions([parent, ...children]);
  return order;
}

export async function splitOrderByItem(id: string): Promise<boolean> {
  const done = await act(id, () => split(id));
  if (done) scheduleRefresh();
  return done;
}

/** The split of a charge was taken back, so its order waits again. The Worker says the same when it's next asked. */
export function splitUndone(transactionId: Id): void {
  follow();
  const order = orderForTransaction(state.orders, transactionId) ?? state.byCharge[transactionId];
  if (order?.status === 'applied') replace({ ...order, status: 'matched' });
}

/** Whether the charge of a matched order can be split by item: it has several, and isn't split another way. */
export function canSplit(order: Order, charge: Transaction | null | undefined): boolean {
  return (
    order.status === 'matched' &&
    !!charge &&
    !charge.isSplitParent &&
    itemsForCharge(order, -charge.amount).length > 1
  );
}

let stopAsked = false;

/** Splits every matched charge that can be, one after the other. One that is refused is left as it is. */
export async function splitAllByItem(): Promise<void> {
  follow();
  if (state.splitting) return;
  const asked = scope;
  const charges = new Map(getFinance().transactions.map((t) => [t.id, t]));
  const todo = (state.orders ?? []).filter((o) =>
    canSplit(o, charges.get(o.matchedTransactionId ?? '')),
  );
  let refused = 0;
  stopAsked = false;
  set({
    splitting: { done: 0, total: todo.length, stopping: false },
    actionError: null,
    failedId: null,
  });
  for (const [i, order] of todo.entries()) {
    if (stopAsked) break;
    try {
      const applied = await split(order.id);
      if (asked !== scope) return;
      replace(applied);
    } catch (e) {
      if (asked !== scope || isSuperseded(e)) return;
      if (!(e instanceof BackendError) || e.offline || e.status >= 500) {
        set({ splitting: null, actionError: errorText(e) });
        scheduleRefresh();
        return;
      }
      refused += 1;
    }
    set({ splitting: { done: i + 1, total: todo.length, stopping: stopAsked } });
  }
  set({
    splitting: null,
    actionError:
      refused === 0
        ? null
        : `${refused === 1 ? "1 charge couldn't" : `${refused} charges couldn't`} be split. Reload the orders and try again.`,
  });
  scheduleRefresh();
}

/** Lets the split that is on its way finish, and starts no other. */
export function stopSplitting(): void {
  stopAsked = true;
  if (state.splitting) set({ splitting: { ...state.splitting, stopping: true } });
}

export function getOrdersState(): OrdersState {
  return state;
}

function subscribe(listener: Listener): () => void {
  watch();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOrders(): OrdersState {
  return useSyncExternalStore(subscribe, getOrdersState, getOrdersState);
}

const holdsCharge = (order: Order): boolean =>
  order.matchedTransactionId !== null && (order.status === 'matched' || order.status === 'applied');

/** The loaded order that holds this transaction (matched or split by item), if any. */
export function orderForTransaction(orders: readonly Order[] | null, id: string): Order | null {
  return orders?.find((o) => o.matchedTransactionId === id && holdsCharge(o)) ?? null;
}

/** Tests: forget everything. */
export function resetOrdersForTests(): void {
  state = EMPTY;
  scope = '';
  inFlight = null;
  stopAsked = false;
}
