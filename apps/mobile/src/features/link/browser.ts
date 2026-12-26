import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { OLD_NAME } from '../../data/backend/oldName';
import { expectBack } from '../lock/trip';

/**
 * Opens a provider's page (the Kite login, the SnapTrade portal) in an
 * in-app browser on the phone. When the Worker's callback sends the browser
 * to this address, the browser closes and the app gets the result. The app
 * answers to both of its names; a Worker from before the rename only sends the
 * browser back to the old one, so that is the one asked for.
 * (The web build uses browser.web.ts.)
 */
export function linkReturnUrl(): string {
  return Linking.createURL('link', { scheme: OLD_NAME });
}

export async function openLinkPage(
  url: string,
): Promise<{ result: 'ok' | 'error' | 'closed'; message: string | null }> {
  expectBack();
  const res = await WebBrowser.openAuthSessionAsync(url, linkReturnUrl());
  if (res.type !== 'success') return { result: 'closed', message: null };
  const back = new URL(res.url);
  const status = back.searchParams.get('status');
  return {
    result: status === 'ok' ? 'ok' : status === 'error' ? 'error' : 'closed',
    message: back.searchParams.get('message'),
  };
}
