/**
 * Shares derived numbers between screens. The dataset is replaced, never
 * changed, so anything computed from it stays right for as long as that object
 * lives, and goes away with it. Home, Budgets and Accounts ask for the same
 * month of spending; only the first one pays for it.
 */
const store = new WeakMap<object, Map<string, { dep: unknown; value: unknown }>>();

/** `compute()` for this owner and key, computed again only when `dep` is another object. */
export function memoOn<T>(owner: object, key: string, dep: unknown, compute: () => T): T {
  let entries = store.get(owner);
  if (!entries) {
    entries = new Map();
    store.set(owner, entries);
  }
  const had = entries.get(key);
  if (had && had.dep === dep) return had.value as T;
  const value = compute();
  entries.set(key, { dep, value });
  return value;
}
