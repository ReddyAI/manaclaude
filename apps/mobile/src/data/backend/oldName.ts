import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The app had this name until December 2026, and kept things on your device
 * under it. The first start after the rename moves them, so the connection to
 * your backend, changes it hasn't confirmed yet and the saved copy of your
 * data all survive the update. The phone's token and saved copy are moved
 * where they are read (`tokenStorage.ts`, `datasetCache.ts`).
 */
export const OLD_NAME = 'billionaire';
export const NAME = 'passbook';

export async function moveFromOldName(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    for (const key of keys.filter((k) => k.startsWith(`${OLD_NAME}.`))) await move(key);
  } catch {
    // Storage can be off in a private window. Then there is nothing to move either.
  }
}

async function move(key: string): Promise<void> {
  const name = `${NAME}${key.slice(OLD_NAME.length)}`;
  const value = await AsyncStorage.getItem(key);
  const wanted = value !== null && (await AsyncStorage.getItem(name)) === null;
  try {
    if (wanted) await AsyncStorage.setItem(name, value);
    await AsyncStorage.removeItem(key);
  } catch {
    // A browser has no room for the saved copy of the data twice.
    await AsyncStorage.removeItem(key);
    if (wanted) await AsyncStorage.setItem(name, value);
  }
}
