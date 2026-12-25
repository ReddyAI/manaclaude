import { useEffect, useRef } from 'react';

/**
 * Tapping the tab you are already on scrolls its list back to the top. The
 * bar says which tab was tapped; the screen in it listens.
 */
const listeners = new Map<string, Set<() => void>>();

export function tabReselected(name: string): void {
  for (const l of listeners.get(name) ?? []) l();
}

export function useTabReselect(name: string | undefined, onReselect: () => void): void {
  const latest = useRef(onReselect);
  useEffect(() => {
    latest.current = onReselect;
  });
  useEffect(() => {
    if (!name) return undefined;
    const set = listeners.get(name) ?? new Set();
    listeners.set(name, set);
    const run = () => latest.current();
    set.add(run);
    return () => {
      set.delete(run);
    };
  }, [name]);
}
