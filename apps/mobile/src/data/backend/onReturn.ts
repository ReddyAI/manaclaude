import { AppState } from 'react-native';
import { getBackendStatus } from './status';
import { canSaveToBackend, scheduleRefresh } from './sync';

/** A shorter look at another app is no time for anything to change here. */
const AWAY_MS = 10_000;
/** A load reads everything you have, and Cloudflare's free plan counts what is read. */
const APART_MS = 60_000;

/**
 * Loads your data again when you come back to the app. An assistant you
 * connected may have saved something meanwhile, or your banks were synced. The
 * same on the web, for a tab you come back to. Returns what stops it.
 */
export function reloadOnReturn(now: () => number = Date.now): () => void {
  let leftAt: number | null = null;
  const watch = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      leftAt ??= now();
      return;
    }
    const away = leftAt === null ? 0 : now() - leftAt;
    leftAt = null;
    if (away < AWAY_MS || !canSaveToBackend()) return;
    const loaded = Date.parse(getBackendStatus().lastLoadedAt ?? '') || 0;
    scheduleRefresh(Math.max(0, loaded + APART_MS - now()), { quiet: true });
  });
  return () => watch.remove();
}
