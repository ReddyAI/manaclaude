import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '@manaclaude/shared';
import { setHapticsEnabled } from '../design/haptics';
import { useStoreOrHeld } from './held';
import { noteKept, noteView } from './kept';

/**
 * App settings, saved on the device (AsyncStorage; localStorage on web).
 * The backend keeps its own copy of some of them (data/backend/settingsSync.ts)
 * so the MCP server and AI jobs can read it.
 *
 * Two ways in, kept apart on purpose:
 * - `updateSettings` is a change you made. Change listeners hear about it.
 * - `applyBackendSettings` is the backend's copy arriving. The screen updates,
 *   but change listeners stay silent, so it is never sent back as if you had
 *   chosen it.
 */

const STORAGE_KEY = 'mana.settings.v1';

type Listener = () => void;
let settings: Settings = DEFAULT_SETTINGS;
let loaded = false;
const listeners = new Set<Listener>();
type ChangeListener = (prev: Settings, next: Settings) => void;
const changeListeners = new Set<ChangeListener>();

function emit(): void {
  setHapticsEnabled(settings.hapticsEnabled);
  for (const l of listeners) l();
}

export function getSettings(): Settings {
  return settings;
}

export function isSettingsLoaded(): boolean {
  return loaded;
}

function merge(saved: Partial<Settings> | null): Settings {
  if (!saved) return DEFAULT_SETTINGS;
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    moneyPolicies: { ...DEFAULT_SETTINGS.moneyPolicies, ...(saved.moneyPolicies ?? {}) },
  };
}

function parse(raw: string | null): Settings {
  return merge(raw ? (JSON.parse(raw) as Partial<Settings>) : null);
}

/** The saved settings without waiting for them. Only a browser can do that; null when it can't. */
export function savedSettingsNow(): Settings | null {
  try {
    return parse(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Load once at startup, before the splash screen hides. */
export async function loadSettings(): Promise<Settings> {
  try {
    settings = parse(await AsyncStorage.getItem(STORAGE_KEY));
  } catch {
    settings = DEFAULT_SETTINGS;
  }
  loaded = true;
  emit();
  return settings;
}

function save(): void {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settings)).catch(() => {
    // Saving can fail in private browsing; the change still applies for this session.
  });
}

/**
 * Settings that are changed on a page itself and only say how it is shown. All
 * others are something you set.
 */
const VIEW_ONLY = [
  'displayCurrencyMode',
  'collapsedBudgetGroups',
  'recurringView',
  'dismissedInsights',
  'welcomeSurveyDone',
] as const satisfies readonly (keyof Settings)[];
export type ViewSetting = (typeof VIEW_ONLY)[number];
const isViewOnly = (key: string): key is ViewSetting =>
  (VIEW_ONLY as readonly string[]).includes(key);

/** A change made by the person using the app. */
export function updateSettings(patch: Partial<Settings>): void {
  const prev = settings;
  settings = merge({ ...settings, ...patch });
  emit();
  save();
  const changed = Object.keys(patch);
  if (changed.length > 0 && changed.every(isViewOnly)) noteView(changed);
  else noteKept();
  for (const l of changeListeners) l(prev, settings);
}

/** The backend's values for some settings. Shown and saved here; not reported as a change. */
export function applyBackendSettings(values: Partial<Settings>): void {
  settings = merge({ ...settings, ...values });
  emit();
  save();
}

/** Hears only changes made through `updateSettings`, with the settings before and after. */
export function subscribeSettingChanges(listener: ChangeListener): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function subscribeSettings(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The settings a screen out of sight still shows. Set by HoldWhileHidden only. */
export const HeldSettings = createContext<Settings | null>(null);

export function useSettings(): Settings {
  return useStoreOrHeld(HeldSettings, subscribeSettings, getSettings);
}
