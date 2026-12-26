/**
 * A picture, a file or a sign-in the app itself sends you out for. Coming back
 * from one soon doesn't lock the app, whatever is set. See lock.ts.
 */
let away = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (next === away) return;
  away = next;
  for (const l of listeners) l();
}

/** Call it right before the camera, a file picker or a sign-in opens. It counts for one trip. */
export const expectBack = (): void => set(true);
export const tripOver = (): void => set(false);
export const onTrip = (): boolean => away;

export function subscribeTrip(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
