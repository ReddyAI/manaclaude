/**
 * Knows whether anything was really saved: on the backend, or on this phone
 * for what stays there. The assistant asks it before it believes an AI that
 * says "added".
 */

/** Every change gets the next number when it is made. */
let made = 0;
/** The newest change that was kept. */
let kept = 0;
/** Changes on their way to the backend, with their numbers. */
const onTheWay = new Map<Promise<unknown>, number>();

/** Something was kept on this phone. */
export function noteKept(): void {
  made += 1;
  kept = made;
}

/** A change on its way. It counts once it has arrived. */
export function countKept<T>(change: Promise<T>): Promise<T> {
  made += 1;
  const mine = made;
  onTheWay.set(change, mine);
  change.then(
    () => {
      onTheWay.delete(change);
      kept = Math.max(kept, mine);
    },
    () => onTheWay.delete(change),
  );
  return change;
}

/** Remember this, to ask later whether anything was kept after it. */
export const keptSoFar = (): number => made;

/** Whether a change made after `since` was kept. Waits for the ones still on their way. */
export async function keptInTheEnd(since: number): Promise<boolean> {
  for (;;) {
    const waiting = [...onTheWay].filter(([, n]) => n > since).map(([change]) => change);
    if (waiting.length === 0) return kept > since;
    await Promise.allSettled(waiting);
  }
}
