import { newCreationKey } from '../../features/import/pendingAccount';
import { BackendError, supersededError } from './client';
import { getBackendConfig } from './config';

/**
 * Retry keys (Codex's items 12, 14 and 20). A key is made once per action
 * and travels with the exact same body. When the answer to a keyed send is
 * lost, sending it once more is safe: the Worker answers with what the first
 * send made (`replayed: true`) instead of doing it twice.
 */
export function newRetryKey(): string {
  return newCreationKey();
}

/** The answer never arrived, or the Worker failed before answering. */
export function isLostAnswer(e: unknown): boolean {
  return e instanceof BackendError && (e.offline || e.status >= 500);
}

/**
 * Sends a keyed request, and once more with the same key when the first
 * answer is lost. `send` must build the same body with the same key each time.
 */
export async function sendKeyed<T>(send: () => Promise<T>): Promise<T> {
  const scope = getBackendConfig().scope;
  try {
    return await send();
  } catch (e) {
    if (!isLostAnswer(e)) throw e;
    // The key belongs to the backend it was sent to: never ask another one.
    if (getBackendConfig().scope !== scope) throw supersededError();
    return send();
  }
}
