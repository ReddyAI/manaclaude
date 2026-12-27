import type { TokenKind } from './tokenStorage';

/**
 * Where the APP_API_TOKEN lives in the web build, and with two-step sign-in this
 * browser's own token: the browser's storage for this site (localStorage), as
 * asked. Anyone with this browser profile can read it, so use the web app only
 * on your own computer.
 */
const KEY: Record<TokenKind, string> = {
  api: 'passbook.apiToken',
  device: 'passbook.deviceToken',
};

export async function readToken(kind: TokenKind = 'api'): Promise<string | null> {
  try {
    return globalThis.localStorage?.getItem(KEY[kind]) ?? null;
  } catch {
    return null;
  }
}

export async function writeToken(token: string | null, kind: TokenKind = 'api'): Promise<void> {
  try {
    if (token) globalThis.localStorage?.setItem(KEY[kind], token);
    else globalThis.localStorage?.removeItem(KEY[kind]);
  } catch {
    // Private browsing can refuse storage; the token then lasts for this tab only.
  }
}
