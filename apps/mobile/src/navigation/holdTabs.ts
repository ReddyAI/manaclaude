import { useEffect } from 'react';

/**
 * Reasons not to turn to the next tab with a swipe: rows are being picked, the
 * assistant is at work, the keyboard is up. The tabs themselves don't know, so
 * whoever does says so here.
 */
interface Hold {
  /** Only while this tab is in front. */
  tab?: string;
}

const holds = new Set<Hold>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of listeners) l();
};

/** Whether swiping is off while this tab is in front. */
export const isHeld = (tab: string): boolean =>
  [...holds].some((h) => h.tab === undefined || h.tab === tab);

export function onHolds(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keeps the finger from turning to another tab for as long as `hold` is true. */
export function useHoldTabs(hold: boolean, tab?: string): void {
  useEffect(() => {
    if (!hold) return undefined;
    const mine: Hold = { tab };
    holds.add(mine);
    changed();
    return () => {
      holds.delete(mine);
      changed();
    };
  }, [hold, tab]);
}
