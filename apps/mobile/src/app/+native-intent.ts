import { SIGNED_IN } from '../features/settings/ai/signedIn';
import { settingsPath } from '../navigation/settingsPages';

/** Where a browser brings you back to: from a bank's login, and from signing in to ChatGPT. */
const FROM_A_BROWSER = [SIGNED_IN, 'passbook://link', 'billionaire://link'];

/**
 * Addresses that open the app. The page that opened the browser is still on
 * screen and takes it from there, so coming back moves nothing. When the phone
 * closed the app meanwhile, that page is opened.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (!FROM_A_BROWSER.some((back) => path.startsWith(back))) return path;
  if (!initial) return null;
  return path.startsWith(SIGNED_IN) ? settingsPath('ai') : path;
}
