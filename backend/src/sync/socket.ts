import type { SocketConnector, SocketLike } from '@manaclaude/shared';
import { ProviderHttpError } from '@manaclaude/connectors';

/**
 * Outbound WebSocket for the few providers that stream their data (Trade
 * Republic). Workers open one with a fetch that asks for an upgrade, to the
 * https:// form of the address; the answer carries the socket, which is
 * accepted and wrapped in the small SocketLike shape the adapters use.
 * `fetcher` is replaced in tests.
 */
export function workerSocketConnector(
  provider: string,
  fetcher: (input: string, init?: RequestInit) => Promise<Response> = (input, init) =>
    fetch(input, init),
): SocketConnector {
  return async (url, headers = {}) => {
    const target = url.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
    let res: Response;
    try {
      res = await fetcher(target, { headers: { ...headers, Upgrade: 'websocket' } });
    } catch {
      throw new ProviderHttpError(provider, 0, 'socket');
    }
    const ws = res.webSocket;
    if (!ws) throw new ProviderHttpError(provider, res.status, 'no socket');
    ws.accept();
    const decoder = new TextDecoder();
    const socket: SocketLike = {
      send: (text) => ws.send(text),
      onMessage: (handler) =>
        ws.addEventListener('message', (e) =>
          handler(typeof e.data === 'string' ? e.data : decoder.decode(e.data)),
        ),
      onClose: (handler) => {
        ws.addEventListener('close', () => handler());
        ws.addEventListener('error', () => handler());
      },
      close: () => {
        try {
          ws.close(1000, 'done');
        } catch {
          // Already closed.
        }
      },
    };
    return socket;
  };
}

/** Connectors whose sync needs a socket from the Worker. */
export const SOCKET_CONNECTORS: Readonly<Record<string, string>> = {
  trade_republic: 'Trade Republic',
};
