import type { Alert } from '@manaclaude/shared';
import { useSyncExternalStore } from 'react';
import { errorText, isSuperseded } from '../../data/backend/client';
import {
  getBackendConfig,
  isBackendReady,
  subscribeBackendConfig,
} from '../../data/backend/config';
import { appendPage } from '../../data/backend/paging';
import { dismissAlert, listAlerts } from './alertsApi';

/**
 * The alerts of the selected backend, shared by the Home row and the Alerts
 * screen so a dismissal shows in both at once. Alerts are read straight from
 * the Worker (they are not part of the dataset) and are never stored on the
 * device. Everything here is dropped when the backend changes.
 */
export interface AlertsState {
  /** null until a list has arrived from this backend. */
  alerts: Alert[] | null;
  loading: boolean;
  /** A plain sentence when the list could not be loaded or a dismissal failed. */
  error: string | null;
  /** Alerts whose dismissal is on its way. */
  dismissing: readonly string[];
  /** Set while the Worker has older alerts than those shown. */
  nextCursor: string | null;
  loadingMore: boolean;
}

const EMPTY: AlertsState = {
  alerts: null,
  loading: false,
  error: null,
  dismissing: [],
  nextCursor: null,
  loadingMore: false,
};

type Listener = () => void;
let state: AlertsState = EMPTY;
/** The backend `state` belongs to. */
let scope = '';
/** Dismissed on this backend in this session: a list that was asked for earlier must not bring them back. */
let dismissed = new Set<string>();
let inFlight: Promise<void> | null = null;
const listeners = new Set<Listener>();
let watching = false;

function set(patch: Partial<AlertsState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** Starts again for another backend. Nothing of the old one's alerts stays on screen. */
function follow(): void {
  const current = getBackendConfig().scope;
  if (current === scope) return;
  scope = current;
  dismissed = new Set();
  inFlight = null;
  state = EMPTY;
  for (const l of listeners) l();
}

function watch(): void {
  if (watching) return;
  watching = true;
  subscribeBackendConfig(follow);
}

/** Loads the list. Calls made while one is on its way share it. */
export function loadAlerts(): Promise<void> {
  watch();
  follow();
  if (!isBackendReady()) return Promise.resolve();
  if (inFlight) return inFlight;
  const asked = scope;
  set({ loading: true, error: null });
  const run: Promise<void> = listAlerts()
    .then(
      (page) => {
        if (asked !== scope) return;
        set({
          alerts: page.items.filter((a) => !dismissed.has(a.id)),
          nextCursor: page.nextCursor,
          loading: false,
        });
      },
      (e: unknown) => {
        // The backend changed under the request: its state was already reset.
        if (asked !== scope || isSuperseded(e)) return;
        set({ loading: false, error: errorText(e) });
      },
    )
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}

/**
 * Dismisses one alert. It leaves the list only after the Worker confirmed;
 * if the Worker cannot be reached it stays, with the reason.
 */
export async function dismiss(id: string): Promise<boolean> {
  watch();
  follow();
  if (state.dismissing.includes(id)) return false;
  const asked = scope;
  set({ dismissing: [...state.dismissing, id], error: null });
  try {
    await dismissAlert(id);
    if (asked !== scope) return false;
    dismissed.add(id);
    set({
      alerts: state.alerts?.filter((a) => a.id !== id) ?? null,
      dismissing: state.dismissing.filter((d) => d !== id),
    });
    return true;
  } catch (e) {
    if (asked !== scope || isSuperseded(e)) return false;
    set({ dismissing: state.dismissing.filter((d) => d !== id), error: errorText(e) });
    return false;
  }
}

/** The kinds that ask the same as the review list: is this second charge, this amount, right? */
const ASKED_IN_REVIEW: readonly Alert['type'][] = ['duplicate', 'unusual'];

/** You looked at the transaction, which answers its alert too. */
export function dismissFor(transactionId: string): void {
  follow();
  for (const a of state.alerts ?? [])
    if (a.transactionId === transactionId && ASKED_IN_REVIEW.includes(a.type)) void dismiss(a.id);
}

/**
 * An alert brought back from the dismissed list: the next load may show it
 * again. Loads it at once.
 */
export function restored(id: string): Promise<void> {
  dismissed.delete(id);
  return loadAlerts();
}

/** Adds the next older page of alerts. Does nothing on the last page. */
export async function loadMoreAlerts(): Promise<void> {
  follow();
  const cursor = state.nextCursor;
  if (!cursor || state.loadingMore || inFlight) return;
  const asked = scope;
  set({ loadingMore: true, error: null });
  try {
    const page = await listAlerts(cursor);
    if (asked !== scope) return;
    set({
      alerts: appendPage(
        state.alerts ?? [],
        page.items.filter((a) => !dismissed.has(a.id)),
      ),
      nextCursor: page.nextCursor,
      loadingMore: false,
    });
  } catch (e) {
    if (asked !== scope || isSuperseded(e)) return;
    set({ loadingMore: false, error: errorText(e) });
  }
}

export function getAlertsState(): AlertsState {
  return state;
}

function subscribe(listener: Listener): () => void {
  watch();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAlerts(): AlertsState {
  return useSyncExternalStore(subscribe, getAlertsState, getAlertsState);
}

/** Tests: forget everything. */
export function resetAlertsForTests(): void {
  state = EMPTY;
  scope = '';
  dismissed = new Set();
  inFlight = null;
}
