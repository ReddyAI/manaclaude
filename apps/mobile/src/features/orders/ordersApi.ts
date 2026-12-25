import type {
  Id,
  Order,
  OrderApplyResponse,
  OrderImportItem,
  OrderImportResponse,
  OrderResponse,
  OrdersResponse,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { pagePath } from '../../data/backend/paging';

/** Orders sent in one request; the Worker takes up to 2000. */
export const IMPORT_CHUNK = 500;

/** GET /v1/orders: newest first, 500 a page, with counts by status for all of them. */
export function listOrders(cursor?: string | null): Promise<OrdersResponse> {
  return api<OrdersResponse>('GET', pagePath('/v1/orders', cursor));
}

/** The order a charge belongs to, however old it is. An older backend answers with its first page. */
export function ordersOfCharge(transactionId: Id): Promise<OrdersResponse> {
  return api<OrdersResponse>(
    'GET',
    `/v1/orders?transactionId=${encodeURIComponent(transactionId)}`,
  );
}

const ZERO: OrderImportResponse = {
  new: 0,
  updated: 0,
  unchanged: 0,
  matched: 0,
  ambiguous: 0,
  unmatched: 0,
};

/**
 * POST /v1/orders/import in parts of 500, adding up the counts. A repeat is
 * safe: the Worker updates an order it has and never makes a second copy.
 * `onProgress` hears how many orders were sent so far.
 */
export async function importOrders(
  orders: readonly OrderImportItem[],
  onProgress?: (sent: number) => void,
): Promise<OrderImportResponse> {
  let sum = { ...ZERO };
  for (let i = 0; i < orders.length; i += IMPORT_CHUNK) {
    const part = orders.slice(i, i + IMPORT_CHUNK);
    const r = await api<OrderImportResponse>(
      'POST',
      '/v1/orders/import',
      { source: 'amazon', orders: part },
      { timeoutMs: 120_000 },
    );
    sum = Object.fromEntries(
      (Object.keys(ZERO) as (keyof OrderImportResponse)[]).map((k) => [k, sum[k] + (r[k] ?? 0)]),
    ) as unknown as OrderImportResponse;
    onProgress?.(i + part.length);
  }
  return sum;
}

export async function matchOrder(id: string, transactionId: string): Promise<Order> {
  return (
    await api<OrderResponse>('POST', `/v1/orders/${encodeURIComponent(id)}/match`, {
      transactionId,
    })
  ).order;
}

export async function dismissOrder(id: string): Promise<Order> {
  return (await api<OrderResponse>('POST', `/v1/orders/${encodeURIComponent(id)}/dismiss`)).order;
}

export function applyOrder(id: string): Promise<OrderApplyResponse> {
  return api<OrderApplyResponse>('POST', `/v1/orders/${encodeURIComponent(id)}/apply`);
}
