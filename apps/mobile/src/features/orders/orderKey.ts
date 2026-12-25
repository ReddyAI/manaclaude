import type { OrderKey, OrderKeyCreateResponse, OrderKeyResponse } from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';
import { getBackendConfig } from '../../data/backend/config';
import { createScopedStore } from '../../data/backend/scopedStore';

/**
 * The key the Chrome extension (extensions/orders) sends orders with. It can
 * only add orders. The Worker keeps a hash of it, so its code is shown once and
 * never kept in the app.
 */
export interface ExtensionLink {
  key: OrderKey | null;
  /** False on a backend from before the extension. */
  supported: boolean;
}

async function readLink(): Promise<ExtensionLink> {
  try {
    const { key } = await api<OrderKeyResponse>('GET', '/v1/orders/key');
    return { key, supported: true };
  } catch (e) {
    if (e instanceof BackendError && e.status === 404) return { key: null, supported: false };
    throw e;
  }
}

export const extensionLink = createScopedStore(readLink);

/**
 * Makes a key; the one before it stops working. The answer is what to paste
 * into the extension: the backend's address with the key behind "#".
 */
export async function makeCode(): Promise<string> {
  const { url } = getBackendConfig();
  const { token } = await extensionLink.mutate(
    () => api<OrderKeyCreateResponse>('POST', '/v1/orders/key'),
    (_, made) => ({ key: made.key, supported: true }),
  );
  return `${url.replace(/\/+$/, '')}/#${token}`;
}

/** The extension can't send anything after this. */
export async function takeKeyBack(): Promise<void> {
  await extensionLink.mutate(
    () => api<OrderKeyResponse>('DELETE', '/v1/orders/key'),
    () => ({ key: null, supported: true }),
  );
}
