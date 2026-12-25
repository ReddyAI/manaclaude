import { useContext, useSyncExternalStore, type Context } from 'react';

const never = () => () => undefined;

/** Reads a store: live, or the copy kept for the screen this is on (see HoldWhileHidden). */
export function useStoreOrHeld<T>(
  held: Context<T | null>,
  subscribe: (listener: () => void) => () => void,
  get: () => T,
): T {
  const copy = useContext(held);
  const read = copy === null ? get : () => copy;
  return useSyncExternalStore(copy === null ? subscribe : never, read, read);
}
