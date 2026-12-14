import type { Order, OrderImportResponse, OrderStatus } from '@manaclaude/shared';
import { useSyncExternalStore } from 'react';
import { errorText, isSuperseded } from '../../data/backend/client';
import {
  getBackendConfig,
  isBackendReady,
  subscribeBackendConfig,
} from '../../data/backend/config';
import { appendPage } from '../../data/backend/paging';
import { scheduleRefresh } from '../../data/backend/sync';
import { parseAmazonOrders } from './amazonCsv';
import { applyOrder, dismissOrder, importOrders, listOrders, matchOrder } from './ordersApi';

/**
 * The Worker's Amazon orders, shared by the Orders screen and the transaction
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
        set({ orders: r.orders, counts: r.counts, nextCursor: r.nextCursor, loading: false });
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
  set({ orders: (state.orders ?? []).map((o) => (o.id === order.id ? order : o)), counts });
}

async function act(id: string, call: () => Promise<Order>, after?: () => void): Promise<boolean> {
  follow();
  const asked = scope;
  set({ busyId: id, actionError: null });
  try {
    const order = await call();
    if (asked !== scope) return false;
    replace(order);
    set({ busyId: null });
    after?.();
    return true;
  } catch (e) {
    if (asked !== scope || isSuperseded(e)) return false;
    set({ busyId: null, actionError: errorText(e) });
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

/** Splits the matched charge by item; the transactions load again to show the lines. */
export function splitOrderByItem(id: string): Promise<boolean> {
  return act(
    id,
    async () => (await applyOrder(id)).order,
    () => scheduleRefresh(0),
  );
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

/** The loaded order that holds this transaction (matched or split by item), if any. */
export function orderForTransaction(orders: readonly Order[] | null, id: string): Order | null {
  return (
    orders?.find(
      (o) => o.matchedTransactionId === id && (o.status === 'matched' || o.status === 'applied'),
    ) ?? null
  );
}

/** Tests: forget everything. */
export function resetOrdersForTests(): void {
  state = EMPTY;
  scope = '';
  inFlight = null;
}
