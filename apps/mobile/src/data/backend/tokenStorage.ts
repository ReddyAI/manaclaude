import * as SecureStore from 'expo-secure-store';
import { NAME, OLD_NAME } from './oldName';

/**
 * Where the APP_API_TOKEN lives on the phone, and with two-step sign-in this
 * phone's own token: the Android Keystore through expo-secure-store, never
 * AsyncStorage. (The web build uses tokenStorage.web.ts.)
 */
export type TokenKind = 'api' | 'device';
const KEY: Record<TokenKind, string> = {
  api: `${NAME}.apiToken`,
  device: `${NAME}.deviceToken`,
};
const OLD_KEY = `${OLD_NAME}.apiToken`;

export async function readToken(kind: TokenKind = 'api'): Promise<string | null> {
  try {
    const token = await SecureStore.getItemAsync(KEY[kind]);
    return token ?? (kind === 'api' ? await moveOld() : null);
  } catch {
    return null;
  }
}

async function moveOld(): Promise<string | null> {
  const token = await SecureStore.getItemAsync(OLD_KEY);
  if (token === null) return null;
  await SecureStore.setItemAsync(KEY.api, token);
  await SecureStore.deleteItemAsync(OLD_KEY);
  return token;
}

export async function writeToken(token: string | null, kind: TokenKind = 'api'): Promise<void> {
  if (token) await SecureStore.setItemAsync(KEY[kind], token);
  else await SecureStore.deleteItemAsync(KEY[kind]);
}
