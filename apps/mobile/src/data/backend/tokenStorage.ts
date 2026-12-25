import * as SecureStore from 'expo-secure-store';
import { NAME, OLD_NAME } from './oldName';

/**
 * Where the APP_API_TOKEN lives on the phone: the Android Keystore through
 * expo-secure-store, never AsyncStorage. (The web build uses tokenStorage.web.ts.)
 */
const KEY = `${NAME}.apiToken`;
const OLD_KEY = `${OLD_NAME}.apiToken`;

export async function readToken(): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(KEY)) ?? (await moveOld());
  } catch {
    return null;
  }
}

async function moveOld(): Promise<string | null> {
  const token = await SecureStore.getItemAsync(OLD_KEY);
  if (token === null) return null;
  await SecureStore.setItemAsync(KEY, token);
  await SecureStore.deleteItemAsync(OLD_KEY);
  return token;
}

export async function writeToken(token: string | null): Promise<void> {
  if (token) await SecureStore.setItemAsync(KEY, token);
  else await SecureStore.deleteItemAsync(KEY);
}
