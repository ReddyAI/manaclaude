import { useState } from 'react';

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

/** True when two pieces of plain data say the same. Anything but objects and arrays counts by identity. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameData(x, b[i]));
  }
  if (!isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && sameData(a[k], b[k]))
  );
}

function isPlain(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && Object.getPrototypeOf(x) === Object.prototype;
}

/**
 * The object from the last render for as long as the new one says the same.
 * What it is handed to (inside `memo`) is then not drawn again.
 */
export function useSame<T>(value: T): T {
  const [kept, setKept] = useState(value);
  if (sameData(kept, value)) return kept;
  setKept(value);
  return value;
}
