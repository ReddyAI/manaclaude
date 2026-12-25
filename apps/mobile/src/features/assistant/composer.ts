import { useSyncExternalStore } from 'react';

/** Whether the "Ask or tell" sheet is open. One sheet serves the button on every page. */

let open = false;
const listeners = new Set<() => void>();

export function setComposer(next: boolean): void {
  open = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useComposer = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
