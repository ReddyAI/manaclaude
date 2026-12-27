import type { Pass, PassBody } from '@manaclaude/shared';
import { useSyncExternalStore } from 'react';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import {
  getBackendConfig,
  isBackendReady,
  subscribeBackendConfig,
} from '../../data/backend/config';
import { holdKind, readHeldKinds, withHeldKind } from './heldKinds';
import { deletePass, putPass, readPasses } from './passesApi';

/**
 * The gift cards and passes of the selected backend, shared by the list and
 * the page of one pass. Kept in memory only, and dropped when the backend
 * changes. Saves show at once and are put back if the Worker refuses them.
 */
export interface PassesState {
  /** null until a list has arrived from this backend. */
  passes: Pass[] | null;
  /** False for a backend from before gift card PINs, and until the list has arrived. */
  keepsPins: boolean;
  loading: boolean;
  error: string | null;
}

const EMPTY: PassesState = { passes: null, keepsPins: false, loading: false, error: null };

type Listener = () => void;
let state: PassesState = EMPTY;
let scope = '';
let inFlight: Promise<void> | null = null;
const listeners = new Set<Listener>();
let watching = false;

function set(patch: Partial<PassesState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function follow(): void {
  const current = getBackendConfig().scope;
  if (current === scope) return;
  scope = current;
  inFlight = null;
  state = EMPTY;
  for (const l of listeners) l();
}

function watch(): void {
  if (watching) return;
  watching = true;
  subscribeBackendConfig(follow);
}

/** Newest first, as the Worker lists them. */
function sorted(passes: Pass[]): Pass[] {
  return [...passes].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  );
}

function replace(id: string, pass: Pass | null): void {
  const list = (state.passes ?? []).filter((p) => p.id !== id);
  set({ passes: sorted(pass ? [...list, pass] : list) });
}

/** What an older backend says about a PIN. The card isn't saved without it: that would look as if the PIN were kept. */
const NO_PINS =
  'Your backend needs an update first. To save the card now, leave the PIN out and add it later.';

/** The backend that refused a kind of barcode in this session: it is older than this app. */
let olderScope = '';

/** Whether the Worker refused the pass because it doesn't know this field. */
const doesntKnow = (e: unknown, field: string) =>
  e instanceof BackendError &&
  e.status === 400 &&
  e.message.startsWith('body: ') &&
  e.message.includes(field);

const put = (id: string, body: PassBody) =>
  putPass(id, body).catch((e: unknown) => {
    throw body.sealedPin && doesntKnow(e, 'sealedPin')
      ? new BackendError(400, 'backend_old', NO_PINS)
      : e;
  });

/**
 * Sends the pass. A backend from before kinds of barcode refuses the whole
 * pass over that one field: it then gets the rest, and the kind stays here.
 */
async function send(id: string, body: PassBody): Promise<Pass> {
  const asked = scope;
  const { codeKind, ...rest } = body;
  if (!codeKind || olderScope !== asked) {
    try {
      const saved = await put(id, codeKind ? body : rest);
      void holdKind(asked, id, null);
      return saved;
    } catch (e) {
      const refused =
        e instanceof BackendError && e.status === 400 && e.message.includes('codeKind');
      if (!refused || !codeKind) throw e;
      olderScope = asked;
    }
  }
  const saved = await put(id, rest);
  if (body.code !== null) await holdKind(asked, id, { kind: codeKind, code: body.code });
  return { ...saved, codeKind };
}

/** Gives a newer backend the kinds that were held here for it. */
async function handOver(passes: readonly Pass[], shown: readonly Pass[]): Promise<void> {
  const asked = scope;
  for (const [i, pass] of passes.entries()) {
    if (asked !== scope) return;
    const { codeKind, id, createdAt: _c, updatedAt: _u, ...rest } = shown[i]!;
    // An older backend leaves the field out of its answer.
    if (pass.codeKind !== null || !codeKind) continue;
    await putPass(id, { ...rest, codeKind }).then(
      () => holdKind(asked, id, null),
      () => {},
    );
  }
}

/** Loads the list. Calls made while one is on its way share it. */
export function loadPasses(): Promise<void> {
  watch();
  follow();
  if (!isBackendReady()) return Promise.resolve();
  if (inFlight) return inFlight;
  const asked = scope;
  set({ loading: true, error: null });
  const run: Promise<void> = Promise.all([readPasses(), readHeldKinds(asked)])
    .then(
      ([{ passes, keepsPins = false }, held]) => {
        if (asked !== scope) return;
        const shown = passes.map((p) => withHeldKind(p, held));
        set({ passes: sorted(shown), keepsPins, loading: false });
        void handOver(passes, shown);
      },
      (e: unknown) => {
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
 * Saves the whole pass under `id`. It shows at once; when the Worker
 * refuses, the pass as it was comes back (unless something changed it since)
 * and the error is thrown for the screen to show.
 */
export async function savePass(id: string, body: PassBody, now: Date = new Date()): Promise<Pass> {
  watch();
  follow();
  const asked = scope;
  const before = state.passes?.find((p) => p.id === id) ?? null;
  const stamp = now.toISOString();
  const shown: Pass = { id, ...body, createdAt: before?.createdAt ?? stamp, updatedAt: stamp };
  replace(id, shown);
  try {
    const saved = await send(id, body);
    if (asked === scope && state.passes?.find((p) => p.id === id) === shown) replace(id, saved);
    return saved;
  } catch (e) {
    if (asked === scope && state.passes?.find((p) => p.id === id) === shown) replace(id, before);
    throw e;
  }
}

/** Deletes a pass. It goes at once and comes back if the Worker refuses. */
export async function removePass(id: string): Promise<void> {
  watch();
  follow();
  const asked = scope;
  const before = state.passes?.find((p) => p.id === id) ?? null;
  replace(id, null);
  try {
    await deletePass(id);
    void holdKind(asked, id, null);
  } catch (e) {
    const now = state.passes?.find((p) => p.id === id);
    if (asked === scope && before && !now) replace(id, before);
    throw e;
  }
}

export function getPassesState(): PassesState {
  return state;
}

function subscribe(listener: Listener): () => void {
  watch();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePasses(): PassesState {
  return useSyncExternalStore(subscribe, getPassesState, getPassesState);
}

/** Tests: forget everything. */
export function resetPassesForTests(): void {
  state = EMPTY;
  scope = '';
  olderScope = '';
  inFlight = null;
}
