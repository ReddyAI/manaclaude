import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { setVibrationChoice, vibrationAbilities } from '../design/haptics';
import {
  usualVibration,
  VIBRATION_STRENGTHS,
  VIBRATION_STYLES,
  type VibrationChoice,
} from '../design/vibrations';
import { noteKept } from './kept';

/**
 * Which vibrations you picked, on this phone only: another one has another
 * motor. Whether there are any at all is one of the settings (hapticsEnabled).
 */
const KEY = 'mana.vibration.v1';

let picked: VibrationChoice | null = null;
const listeners = new Set<() => void>();

function set(next: VibrationChoice | null): void {
  picked = next;
  setVibrationChoice(next);
  for (const l of listeners) l();
}

export async function loadVibration(): Promise<void> {
  const saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null') as VibrationChoice | null;
  if (
    saved &&
    VIBRATION_STYLES.includes(saved.style) &&
    VIBRATION_STRENGTHS.includes(saved.strength)
  )
    set(saved);
}

/** Uses it from now on. */
export function pickVibration(next: VibrationChoice): void {
  set(next);
  noteKept();
  // Without storage it lasts until the app is closed.
  AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What is used now; null where the app has no vibrations of its own to pick from. */
export function useVibration(): VibrationChoice | null {
  const mine = useSyncExternalStore(
    subscribe,
    () => picked,
    () => picked,
  );
  const can = vibrationAbilities();
  return can && (mine ?? usualVibration(can));
}
