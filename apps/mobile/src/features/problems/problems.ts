import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import {
  errorName,
  placesOf,
  PROBLEM_LIMITS,
  PROBLEM_SHAPES,
  safeMessage,
  stackOf,
  type ProblemKind,
  type ProblemReport,
  type ProblemSaved,
} from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';
import { isBackendReady } from '../../data/backend/config';
import { getBackendStatus, subscribeBackendStatus } from '../../data/backend/status';
import { pageAt, putBefore, stepsSoFar, watchSteps, type Step } from '../../data/steps';
import { BUILD_COMMIT } from '../status/updates';

/**
 * Reports of what went wrong. One waits on this phone until your own backend has
 * taken it; no other service gets any. What is in one: packages/shared/src/api/problems.ts.
 */

const WAITING = 'passbook.problems';
const STEPS = 'passbook.steps';
/** More than that can't wait: the oldest go. */
const MOST = 10;
/** After a backend didn't take one. */
const AGAIN_MS = 60_000;

export interface ProblemsState {
  /** The oldest first. */
  waiting: readonly ProblemReport[];
  /** The numbers your backend gave, by the id of the report. */
  numbers: Readonly<Record<string, number>>;
  /** Your backend doesn't know what a report is yet. */
  older: boolean;
}

let state: ProblemsState = { waiting: [], numbers: {}, older: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<ProblemsState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const getProblems = (): ProblemsState => state;
export const useProblems = (): ProblemsState =>
  useSyncExternalStore(subscribe, getProblems, getProblems);

/** What was already reported since the app was started. A page that fails again and again is one trouble. */
const reported = new Map<string, string>();

let saving: Promise<unknown> = Promise.resolve();
function save(): void {
  const text = JSON.stringify(state.waiting);
  saving = saving.then(() => AsyncStorage.setItem(WAITING, text)).catch(() => {});
}
/** Once everything said so far is on the phone's storage. */
export const problemsSaved = (): Promise<unknown> => saving;

/** "Android 16", or the browser by its name. */
export function systemName(): string {
  const release = (Platform.constants as { Release?: string } | undefined)?.Release;
  const name =
    Platform.OS === 'web'
      ? (/\b(Firefox|Chrome|Version)\/(\d+)/.exec(globalThis.navigator?.userAgent ?? '') ?? [])
          .slice(1)
          .join(' ')
          .replace('Version', 'Safari') || 'A browser'
      : `${Platform.OS === 'android' ? 'Android' : 'iOS'} ${release ?? Platform.Version}`;
  return PROBLEM_SHAPES.version.test(name) ? name : Platform.OS;
}

const version = (Constants.expoConfig?.version ?? '').slice(0, 40);
const commit = /^[0-9a-f]{0,40}$/.test(BUILD_COMMIT) ? BUILD_COMMIT : '';

/** Adds one, unless the same one is there already. */
export function addProblem(
  p: Pick<ProblemReport, 'id' | 'kind' | 'name' | 'message' | 'places' | 'parts'> & { at: number },
): void {
  if (state.waiting.some((w) => w.id === p.id) || state.numbers[p.id] !== undefined) return;
  const { at, ...rest } = p;
  const page = pageAt(at);
  const report: ProblemReport = {
    ...rest,
    at: new Date(at).toISOString(),
    page: PROBLEM_SHAPES.page.test(page) ? page : '',
    times: 1,
    app: { version, commit },
    os: systemName(),
    steps: stepsSoFar()
      .filter((s) => s.at <= at)
      .map(({ at: then, ...step }) => ({ ago: Math.round((at - then) / 100) / 10, ...step })),
  };
  set({ waiting: [...state.waiting, report].slice(-MOST) });
  save();
  void sendProblems();
}

const newId = () =>
  `prb_${Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 7)).join('')}`;

/** No connection, or an answer nobody waits for any more: that isn't trouble in the app. */
const isNothing = (e: unknown) =>
  (e instanceof BackendError && e.status === 0) || errorName(e) === 'AbortError';

/**
 * Notes an error, and gives the id of its report; null for one that is no trouble.
 * `parts` is React's list of what the page is made of around it.
 */
export function reportProblem(kind: ProblemKind, e: unknown, parts?: string | null): string | null {
  if (isNothing(e)) return null;
  const name = errorName(e);
  const message = safeMessage(
    e instanceof BackendError ? `HTTP ${e.status} ${e.code}` : (e as Error | null)?.message,
  );
  const places = placesOf(stackOf(e));
  const at = Date.now();
  const trouble = [name, message, places[0], pageAt(at)].join('|');
  const before = reported.get(trouble);
  if (before) {
    if (state.waiting.some((w) => w.id === before)) {
      set({
        waiting: state.waiting.map((w) =>
          w.id === before ? { ...w, times: Math.min(w.times + 1, PROBLEM_LIMITS.times) } : w,
        ),
      });
      save();
    }
    return before;
  }
  const id = newId();
  reported.set(trouble, id);
  addProblem({ id, kind, at, name, message, places, parts: placesOf(parts, PROBLEM_LIMITS.parts) });
  return id;
}

let sending = false;
let notBefore = 0;

/** Sends what waits, one after the other, as soon as there is a backend that answers. */
export async function sendProblems(): Promise<void> {
  if (sending || state.older || Date.now() < notBefore) return;
  if (!isBackendReady() || getBackendStatus().mode !== 'live') return;
  sending = true;
  try {
    for (let next = state.waiting[0]; next; next = state.waiting[0]) {
      const { id } = next;
      const saved = await api<ProblemSaved>('POST', '/v1/problems', next).catch((e: unknown) => {
        // One that isn't taken now won't be later either.
        if (e instanceof BackendError && e.status === 400) return null;
        throw e;
      });
      set({
        waiting: state.waiting.filter((w) => w.id !== id),
        numbers: saved ? { ...state.numbers, [id]: saved.number } : state.numbers,
      });
      save();
    }
  } catch (e) {
    notBefore = Date.now() + AGAIN_MS;
    if (e instanceof BackendError && e.status === 404) set({ older: true });
  } finally {
    sending = false;
  }
}

/** The backend answered with its list, so it was updated meanwhile. */
export function backendTakesThem(): void {
  if (!state.older) return;
  notBefore = 0;
  set({ older: false });
  void sendProblems();
}

/** The steps are on the phone's storage soon after each: a crash leaves no time to save them. */
const STEPS_MS = 250;
let timer: ReturnType<typeof setTimeout> | null = null;
export function saveSteps(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  AsyncStorage.setItem(STEPS, JSON.stringify(stepsSoFar())).catch(() => {});
}

async function read<T>(key: string): Promise<T[]> {
  try {
    const kept = JSON.parse((await AsyncStorage.getItem(key)) ?? '[]') as unknown;
    return Array.isArray(kept) ? (kept as T[]) : [];
  } catch {
    return [];
  }
}

/** Takes up what was left on the phone when the app was closed. */
export async function loadProblems(): Promise<void> {
  const [steps, waiting] = await Promise.all([read<Step>(STEPS), read<ProblemReport>(WAITING)]);
  putBefore(steps);
  watchSteps(() => {
    timer ??= setTimeout(saveSteps, STEPS_MS);
  });
  if (waiting.length > 0) set({ waiting: [...waiting, ...state.waiting].slice(-MOST) });
  subscribeBackendStatus(() => {
    if (state.waiting.length > 0) void sendProblems();
  });
  void sendProblems();
}

/** Tests: as if the app had just been put on. */
export function resetProblems(): void {
  state = { waiting: [], numbers: {}, older: false };
  reported.clear();
  sending = false;
  notBefore = 0;
  watchSteps(null);
}
