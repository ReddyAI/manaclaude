import * as SecureStore from 'expo-secure-store';
import type { PinKey } from './cipher';

/**
 * The keys of the gift card PINs, in the phone's secure storage beside the
 * lock. The recovery code itself is kept nowhere. There is more than one key
 * only when a new code was made because the first one was lost.
 */
const STORE = 'passbook.passPins';

interface Kept {
  /** The key new PINs are sealed with. */
  use: string;
  /** Each key by its id. */
  keys: Record<string, string>;
}

/** Throws when the storage can't be read: that must not look like "there is no key yet". */
async function read(): Promise<Kept | null> {
  const saved = await SecureStore.getItemAsync(STORE);
  return saved ? (JSON.parse(saved) as Kept) : null;
}

const found = (kept: Kept | null, id: string | undefined): PinKey | null => {
  const key = id && kept?.keys[id];
  return key ? { id, key } : null;
};

/** The key with this id, if a code was typed for it here. */
export const keyFor = async (id: string): Promise<PinKey | null> => found(await read(), id);

/** The key for a new PIN. */
export async function currentKey(): Promise<PinKey | null> {
  const kept = await read();
  return found(kept, kept?.use);
}

/** Keeps a key. New PINs take it when it comes from a new code, or when it is the first one here. */
export async function keepKey({ id, key }: PinKey, { fresh }: { fresh: boolean }): Promise<void> {
  const kept = await read();
  await SecureStore.setItemAsync(
    STORE,
    JSON.stringify({
      use: fresh || !kept ? id : kept.use,
      keys: { ...kept?.keys, [id]: key },
    } satisfies Kept),
  );
}
