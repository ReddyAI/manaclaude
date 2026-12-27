import { useSyncExternalStore } from 'react';
import type { SettingId } from './settingsIndex';
import { settingOf } from './settingsIndex';

/**
 * The setting that was picked from the search. Its row scrolls into view and
 * is tinted for a moment, on a page that may only open now.
 */

/** A page slides in first, and what it asks the backend for comes a little later. */
const LOOK_FOR_MS = 900;

let wanted: SettingId | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const there = new Map<SettingId, number>();
const listeners = new Set<() => void>();

function set(next: SettingId | null): void {
  clearTimeout(timer);
  wanted = next;
  for (const l of listeners) l();
  if (next === null) return;
  // Not on the page, such as a fingerprint without a lock: show what it depends on.
  timer = setTimeout(() => {
    if (!there.has(next)) set(settingOf(next).under ?? null);
  }, LOOK_FOR_MS);
}

export const showSetting = (id: SettingId): void => set(id);

/** It has been seen. */
export function settingShown(id: SettingId): void {
  if (wanted === id) set(null);
}

/** Says that this setting's row is on the page. Gives what takes that back. */
export function settingIsThere(id: SettingId): () => void {
  there.set(id, (there.get(id) ?? 0) + 1);
  return () => {
    const left = (there.get(id) ?? 1) - 1;
    if (left > 0) there.set(id, left);
    else there.delete(id);
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useIsWanted(id: SettingId | undefined): boolean {
  const look = () => id !== undefined && wanted === id;
  return useSyncExternalStore(subscribe, look, look);
}
