import type { OrderImportItem, OrderImportResponse, OrderSource } from '@manaclaude/shared';

/** Where the orders go: the person's own Worker, with a key that can only send orders in. */
export interface Connection {
  url: string;
  key: string;
}

/** The code Passbook shows: the backend's address with the key behind "#". */
export function parseCode(text: string): Connection | null {
  let address: URL;
  try {
    address = new URL(text.trim());
  } catch {
    return null;
  }
  const onThisComputer =
    address.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(address.hostname);
  if (address.protocol !== 'https:' && !onThisComputer) return null;
  const key = address.hash.slice(1);
  if (!/^pbo_[\w-]{20,}$/.test(key)) return null;
  return { url: `${address.origin}${address.pathname}`.replace(/\/+$/, ''), key };
}

/** What Chrome has to be asked for before the first request there. */
export const permissionFor = (connection: Connection) => `${new URL(connection.url).origin}/*`;

export type Sent = { result: OrderImportResponse } | { error: string };

/** Chrome ends a background script that waits longer than 30 seconds for one answer. */
const TIMEOUT_MS = 25_000;

/** Sends orders in. An empty list only checks the key. */
export async function sendOrders(
  connection: Connection,
  source: OrderSource,
  orders: readonly OrderImportItem[],
  fetcher: typeof fetch = fetch,
): Promise<Sent> {
  for (let attempt = 1; ; attempt++) {
    let status = 0;
    try {
      const res = await fetcher(`${connection.url}/v1/orders/import`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${connection.key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ source, orders }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      if (res.ok) return { result: (await res.json()) as OrderImportResponse };
    } catch {
      // No answer at all; tried once more below.
    }
    if ((status === 0 || status >= 500) && attempt < 2) continue;
    return { error: sendError(status) };
  }
}

function sendError(status: number): string {
  if (status === 401)
    return 'Passbook no longer takes this code. Make a new one there and connect again.';
  if (status === 0) return "Your backend didn't answer. Check your connection and try again.";
  if (status === 404) return "Your backend is older than this extension and can't take orders yet.";
  return `Your backend refused the orders (${status}).`;
}
