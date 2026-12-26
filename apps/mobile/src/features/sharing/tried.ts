import type { Id } from '@manaclaude/shared';

/** What the keeper (keeper.ts) did or tried by itself since the app was opened. It leaves these alone. */
export const tried = new Set<Id>();

/**
 * You said something else about an entry, so what was done with it before no
 * longer counts. It is left alone until that is saved, and looked at anew then.
 */
export function lookAnewAt(id: Id, saved: Promise<unknown>): void {
  tried.add(id);
  void saved.finally(() => tried.delete(id));
}
