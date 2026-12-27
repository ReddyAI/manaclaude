import { useSyncExternalStore } from 'react';
import { AppState, BackHandler } from 'react-native';
import { noteKept } from '../../data/kept';
import { coverApp } from '../../design/reach';
import {
  askFinger,
  hasFinger,
  lockPhone,
  readKept,
  writeKept,
  type FingerAnswer,
  type LockPhone,
} from './phone';
import { onTrip, subscribeTrip, tripOver } from './trip';

/**
 * The lock: a fingerprint or a PIN when Passbook opens, and again when you
 * come back after a while. It belongs to this phone, so nothing of it is
 * synced or sent anywhere.
 */

export const PIN_MIN = 4;
export const PIN_MAX = 6;

/** How long out of sight before it asks again, in seconds. */
export const AFTER = [0, 60, 300] as const;
export type After = (typeof AFTER)[number];

/** A trip the app itself sent you on may take this long. */
const TRIP_SECONDS = 300;

/** Wrong PINs before it makes you wait, and then how long, in seconds, for each one after that. */
const FREE_TRIES = 4;
const WAITS = [30, 60, 300, 900, 3600] as const;

/** Rounds of PBKDF2-SHA256, as OWASP asks for since 2023. */
const ROUNDS = 600_000;
/** Before December 27, 2026. Such a PIN is scrambled again when it is typed right. */
const OLD_ROUNDS = 100_000;

interface Kept {
  salt: string;
  scrambled: string;
  /** Missing: OLD_ROUNDS. */
  rounds?: number;
  /** How many digits the PIN has, so the last one opens it. */
  digits: number;
  finger: boolean;
  /**
   * The phone knows the fingers there were when the PIN was typed last. False
   * where it can't do that; missing from before the app asked it to.
   */
  trusted?: boolean;
  after: After;
  /** Wrong PINs since the last right one. */
  wrong: number;
  /** The wait after the last wrong one, in ms, and how long the phone has to be on when it's over. */
  wait: number;
  until: number;
}

/** Why the lock screen is up: to open the app, before the lock itself is changed, or before a PIN is shown. */
export type Asks = 'open' | 'change' | 'show';

export interface LockState {
  /** Has a PIN, so it locks. */
  on: boolean;
  digits: number;
  finger: boolean;
  after: After;
  wrong: number;
  asks: Asks | null;
  /** Goes up each time the finger should be asked for without a tap. */
  round: number;
}

const OFF: LockState = {
  on: false,
  digits: PIN_MIN,
  finger: false,
  after: 0,
  wrong: 0,
  asks: null,
  round: 0,
};

let kept: Kept | null = null;
let state = OFF;
/** Who waits for the lock screen that comes before a change. */
let answer: ((yes: boolean) => void) | null = null;
const listeners = new Set<() => void>();

const BACK: Record<Asks, () => void> = {
  open: () => BackHandler.exitApp(),
  change: () => notNow(),
  show: () => notNow(),
};

function set(next: Partial<LockState>): void {
  state = { ...state, ...next };
  coverApp(state.asks && BACK[state.asks]);
  for (const l of listeners) l();
}

export const getLock = (): LockState => state;

export function useLock(): LockState {
  return useSyncExternalStore(subscribe, getLock, getLock);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function keep(next: Kept | null): Promise<void> {
  kept = next;
  await writeKept(next && JSON.stringify(next));
  set(
    next
      ? {
          on: true,
          digits: next.digits,
          finger: next.finger,
          after: next.after,
          wrong: next.wrong,
        }
      : { ...OFF, round: state.round },
  );
}

/** Reads the lock before the first page is drawn. With one, the app starts locked. */
export async function loadLock(): Promise<void> {
  const phone = lockPhone();
  if (!phone) return;
  const saved = await readKept();
  if (!saved) return;
  kept = JSON.parse(saved) as Kept;
  const { digits, finger, after, wrong, wait, until } = kept;
  set({ on: true, digits, finger, after, wrong, asks: 'open', round: state.round + 1 });
  // The phone was started again since, so it counts from 0 and the wait begins anew.
  const now = phone.upFor();
  if (until - now > wait) await keep({ ...kept, until: now + wait });
}

/** From how long an absence on it asks, in ms. Below 0 without a lock. */
const longestAway = (): number =>
  state.on ? Math.max(state.after, onTrip() ? TRIP_SECONDS : 0) * 1000 : -1;

export function useLongestAway(): number {
  return useSyncExternalStore(subscribeBoth, longestAway, longestAway);
}

function subscribeBoth(listener: () => void): () => void {
  const stops = [subscribe(listener), subscribeTrip(listener)];
  return () => stops.forEach((stop) => stop());
}

function settle(yes: boolean): void {
  answer?.(yes);
  answer = null;
}

/** Locks it when you were away long enough. Gives what stops that. */
export function watchReturns(): () => void {
  const watch = AppState.addEventListener('change', (now) => {
    const phone = lockPhone();
    if (now !== 'active' || !phone) return;
    const away = phone.awayFor();
    if (away > 0 && state.on) {
      const lock = state.asks === 'open' || away >= longestAway();
      if (lock) settle(false);
      const asks = lock ? 'open' : state.asks;
      set({ asks, round: state.round + (asks ? 1 : 0) });
    }
    if (away > 0) tripOver();
    // Otherwise the lock screen takes it off, once it's there.
    if (!state.asks) phone.uncover().catch(() => {});
  });
  return () => watch.remove();
}

function open(): void {
  settle(true);
  set({ asks: null });
}

/** Closes a lock screen that came up over an open app. */
export function notNow(): void {
  if (state.asks === 'open') return;
  settle(false);
  set({ asks: null });
}

/**
 * Asks for the finger or the PIN, each time. Says yes at once when there is no
 * lock, so what may only be seen behind one has to look at `getLock().on` first.
 */
export function confirmOwner(why: Exclude<Asks, 'open'> = 'change'): Promise<boolean> {
  if (!state.on) return Promise.resolve(true);
  settle(false);
  return new Promise((resolve) => {
    answer = resolve;
    set({ asks: why, round: state.round + 1 });
  });
}

let asked = 0;

/** True once for each time the finger should be asked for without a tap. */
export function takeRound(): boolean {
  const now = state.finger && asked !== state.round;
  asked = state.round;
  return now;
}

/** How long until the next PIN can be tried, in ms. */
export function waitLeft(): number {
  const phone = lockPhone();
  if (!phone || !kept) return 0;
  return Math.max(0, kept.until - phone.upFor());
}

/** Opens it when the PIN is right. */
export async function tryPin(pin: string): Promise<boolean> {
  const phone = lockPhone();
  if (!phone || !kept || waitLeft() > 0) return false;
  if ((await phone.scramble(pin, kept.salt, kept.rounds ?? OLD_ROUNDS)) === kept.scrambled) {
    if (kept.wrong > 0) await keep({ ...kept, wrong: 0, wait: 0, until: 0 });
    const typed = kept;
    open();
    // The app is open by then. Nobody has to wait for it, and next time it is tried again.
    void renew(phone, pin, typed).catch(() => {});
    return true;
  }
  const wrong = kept.wrong + 1;
  const seconds = wrong <= FREE_TRIES ? 0 : (WAITS[wrong - FREE_TRIES - 1] ?? WAITS.at(-1)!);
  await keep({ ...kept, wrong, wait: seconds * 1000, until: phone.upFor() + seconds * 1000 });
  return false;
}

/** What only the right PIN allows: more rounds for one that was kept with fewer, and new fingers. */
async function renew(phone: LockPhone, pin: string, typed: Kept): Promise<void> {
  const next: Partial<Kept> = {};
  if (typed.finger && !(await phone.sameFingers())) next.trusted = await phone.trustFingers();
  if ((typed.rounds ?? OLD_ROUNDS) < ROUNDS) {
    next.salt = phone.newSalt();
    next.scrambled = await phone.scramble(pin, next.salt, ROUNDS);
    next.rounds = ROUNDS;
  }
  // Turned off meanwhile, or another PIN was chosen.
  if (kept?.salt === typed.salt && Object.keys(next).length > 0) await keep({ ...kept, ...next });
}

const FINGER_FOR: Record<Asks, string> = {
  open: 'Open Passbook',
  change: 'Change the lock',
  show: 'Show the PIN',
};

/** Opens it when the finger is right. */
export async function tryFinger(): Promise<FingerAnswer> {
  const phone = lockPhone();
  if (!phone || !kept) return 'missing';
  // Somebody who knows how to open the phone could have added a finger of their own.
  if (!(await phone.sameFingers().catch(() => false)))
    return kept.trusted ? 'added' : kept.trusted === undefined ? 'first' : 'missing';
  const got = await askFinger(FINGER_FOR[state.asks ?? 'open']);
  // Too late, when the PIN was typed meanwhile.
  if (got !== 'yes' || !state.asks || !kept) return got;
  if (kept.wrong > 0) await keep({ ...kept, wrong: 0, wait: 0, until: 0 });
  open();
  return got;
}

/** Turns the lock on, or gives it another PIN. */
export async function setPin(pin: string): Promise<void> {
  const phone = lockPhone();
  if (!phone) return;
  const salt = phone.newSalt();
  const finger = kept ? kept.finger : await hasFinger();
  await keep({
    salt,
    scrambled: await phone.scramble(pin, salt, ROUNDS),
    rounds: ROUNDS,
    digits: pin.length,
    finger,
    trusted: finger && (await phone.trustFingers()),
    after: kept?.after ?? 0,
    wrong: 0,
    wait: 0,
    until: 0,
  });
  noteKept();
}

export async function changeLock(next: { finger?: boolean; after?: After }): Promise<void> {
  if (!kept) return;
  // The PIN was typed right before, because the finger was off.
  const trusted = next.finger ? await lockPhone()?.trustFingers() : kept.trusted;
  await keep({ ...kept, ...next, trusted });
  noteKept();
}

export async function turnLockOff(): Promise<void> {
  await keep(null);
  noteKept();
}

/** Tests: as if the app had just been started. */
export function resetLockForTests(): void {
  kept = null;
  answer = null;
  asked = 0;
  set(OFF);
}
