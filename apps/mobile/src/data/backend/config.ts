import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { readToken, writeToken } from './tokenStorage';

/**
 * Where the backend is and how to talk to it: the Worker URL (prefilled from
 * EXPO_PUBLIC_API_URL, which the deploy bakes into the web build) and the
 * APP_API_TOKEN you type in Settings, Backend. The URL is not secret and sits
 * in AsyncStorage; the token goes to tokenStorage (secure store on the phone,
 * browser storage on the web). When both are set the app uses your data;
 * otherwise it shows the sample data.
 *
 * With two-step sign-in on, that token only connects a device, and this one then
 * has a token of its own (`deviceToken`), which goes with every request instead.
 */

export interface BackendConfig {
  url: string;
  token: string;
  /** This phone's or browser's own token, or '' while two-step sign-in is off. */
  deviceToken: string;
  loaded: boolean;
  /**
   * Names the backend these credentials select. A new random value is made
   * every time the URL or token changes (and when the token is forgotten or this
   * device is signed out), so requests, saved copies and waiting changes made for
   * one backend can be told apart from another's. It is not derived from the
   * token. A new `deviceToken` keeps it: the data is the same.
   */
  scope: string;
}

const URL_KEY = 'passbook.backendUrl';
const SCOPE_KEY = 'passbook.backendScope';

type Listener = () => void;
let config: BackendConfig = {
  url: defaultUrl(),
  token: '',
  deviceToken: '',
  loaded: false,
  scope: '',
};
const listeners = new Set<Listener>();

function newScope(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function storeScope(scope: string): Promise<void> {
  try {
    await AsyncStorage.setItem(SCOPE_KEY, scope);
  } catch {
    // Without storage the scope lasts for this session, which only costs a fresh load next time.
  }
}

export function defaultUrl(): string {
  return normalizeUrl(process.env.EXPO_PUBLIC_API_URL ?? '');
}

/** Trims spaces and trailing slashes; adds https:// when the scheme is missing. */
export function normalizeUrl(raw: string): string {
  const text = raw.trim().replace(/\/+$/, '');
  if (!text) return '';
  return /^https?:\/\//i.test(text) ? text : `https://${text}`;
}

export function isValidUrl(raw: string): boolean {
  try {
    const url = new URL(normalizeUrl(raw));
    return (
      url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function emit(): void {
  for (const l of listeners) l();
}

export function getBackendConfig(): BackendConfig {
  return config;
}

/** True when the app should load and save through the backend. */
export function isBackendReady(c: BackendConfig = config): boolean {
  return c.loaded && c.url !== '' && c.token !== '';
}

/** What a request carries: this device's own token once it has one. */
export const bearer = (c: BackendConfig = config): string => c.deviceToken || c.token;

export async function loadBackendConfig(): Promise<BackendConfig> {
  let url = '';
  try {
    url = (await AsyncStorage.getItem(URL_KEY)) ?? '';
  } catch {
    url = '';
  }
  const [token, deviceToken] = await Promise.all([
    readToken().then((t) => t ?? ''),
    readToken('device').then((t) => t ?? ''),
  ]);
  let scope = '';
  try {
    scope = (await AsyncStorage.getItem(SCOPE_KEY)) ?? '';
  } catch {
    scope = '';
  }
  if (!scope) {
    scope = newScope();
    await storeScope(scope);
  }
  config = { url: normalizeUrl(url) || defaultUrl(), token, deviceToken, loaded: true, scope };
  emit();
  return config;
}

/**
 * `deviceToken` is the one this backend just gave for a code. Without it, the one
 * there is stays while the address and the token do.
 */
export async function saveBackendConfig(next: {
  url: string;
  token: string;
  deviceToken?: string;
}): Promise<void> {
  const url = normalizeUrl(next.url);
  const token = next.token.trim();
  try {
    await AsyncStorage.setItem(URL_KEY, url);
  } catch {
    // Storage can fail in private browsing; the value still applies for this session.
  }
  await writeToken(token || null);
  const same = config.loaded && url === config.url && token === config.token && config.scope !== '';
  const deviceToken = next.deviceToken ?? (same ? config.deviceToken : '');
  await writeToken(deviceToken || null, 'device');
  const scope = same ? config.scope : newScope();
  if (!same) await storeScope(scope);
  config = { url, token, deviceToken, loaded: true, scope };
  emit();
}

/**
 * Two-step sign-in was turned on from here (a token) or is off (null). In use at
 * once, even when the phone can't store it: it is asked for a code next time then.
 */
export async function setDeviceToken(token: string | null): Promise<void> {
  config = { ...config, deviceToken: token ?? '' };
  emit();
  await writeToken(token, 'device').catch(() => {});
}

/**
 * This device was signed out from another one. Its copy of your data goes, as
 * with "Forget token"; the address and the token stay, to connect it again with a code.
 */
export async function leaveBackend(): Promise<void> {
  const scope = newScope();
  config = { ...config, deviceToken: '', scope };
  emit();
  await Promise.all([writeToken(null, 'device').catch(() => {}), storeScope(scope)]);
}

/** Forget the token (the URL stays). The app goes back to the sample data. */
export async function forgetBackendToken(): Promise<void> {
  const scope = newScope();
  // The new scope applies at once, so answers still on their way are dropped
  // even while the secure store is busy removing the token.
  config = { ...config, token: '', deviceToken: '', loaded: true, scope };
  emit();
  await Promise.all([writeToken(null), writeToken(null, 'device'), storeScope(scope)]);
}

/** Tests: set the config without storage. A changed URL or token gets a new scope, as in the app. */
export function setBackendConfigForTests(next: Partial<BackendConfig>): void {
  const merged = { ...config, loaded: true, ...next };
  const changed = merged.url !== config.url || merged.token !== config.token;
  config = {
    ...merged,
    scope: next.scope ?? (changed || !config.scope ? newScope() : config.scope),
  };
  emit();
}

export function subscribeBackendConfig(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBackendConfig(): BackendConfig {
  return useSyncExternalStore(subscribeBackendConfig, getBackendConfig, getBackendConfig);
}
