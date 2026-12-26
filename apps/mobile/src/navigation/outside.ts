import * as Linking from 'expo-linking';

/**
 * Opens a page outside the app, in the browser or in the app it belongs to.
 * False when nothing here can. (The web build uses outside.web.ts.)
 */
export async function openOutside(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
