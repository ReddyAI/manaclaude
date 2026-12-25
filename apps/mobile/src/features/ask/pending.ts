import { useSyncExternalStore } from 'react';

/** A question typed elsewhere, for the Ask page to send as soon as it is there. */

let waiting: string | null = null;
const listeners = new Set<() => void>();

export function setPendingQuestion(question: string | null): void {
  waiting = question;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const usePendingQuestion = (): string | null =>
  useSyncExternalStore(
    subscribe,
    () => waiting,
    () => null,
  );
