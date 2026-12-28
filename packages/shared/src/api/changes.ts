import type { Id, IsoDateTime } from '../model/common';

/**
 * The record of changes: who changed what in your books, and what it was before.
 * Kept for 180 days. An older Worker answers 404.
 */

/** Who made a change. */
export type ChangeWho =
  /** You, in the app. With two-step sign-in on, `byName` is the device. */
  | 'you'
  /** The app's assistant, for you. */
  | 'assistant'
  /** Claude or another app you connected; `byName` says which. */
  | 'app'
  /** A bank or broker's sync. */
  | 'sync'
  /** The jobs of the night. */
  | 'night'
  /** A file you imported. */
  | 'import'
  /** Not through the backend: a workflow on GitHub, or the database itself. */
  | 'outside';
export const CHANGE_WHO: readonly ChangeWho[] = [
  'you',
  'assistant',
  'app',
  'sync',
  'night',
  'import',
  'outside',
];

export type ChangeKind =
  | 'transaction'
  | 'account'
  | 'transfer'
  | 'money_back'
  | 'category'
  | 'category_group'
  | 'tag'
  | 'person'
  | 'merchant'
  | 'rule'
  | 'budget'
  | 'goal'
  | 'bill'
  | 'pass'
  | 'connection'
  | 'settings'
  /** Two-step sign-in, and the devices that came in with it. */
  | 'sign_in'
  /** Claude or another app that was let in, or the Chrome extension's key. */
  | 'key'
  /** The whole of a sync, a night's jobs, an import or a restore, with its counts. */
  | 'run';
export const CHANGE_KINDS: readonly ChangeKind[] = [
  'transaction',
  'account',
  'transfer',
  'money_back',
  'category',
  'category_group',
  'tag',
  'person',
  'merchant',
  'rule',
  'budget',
  'goal',
  'bill',
  'pass',
  'connection',
  'settings',
  'sign_in',
  'key',
  'run',
];

export type ChangeWhat =
  | 'added'
  | 'changed'
  | 'deleted'
  /** A run that finished. */
  | 'ran'
  /** An import that was taken back. */
  | 'undone'
  /** A backup that was put back. */
  | 'restored'
  | 'signed_in'
  | 'refused'
  | 'signed_out'
  | 'turned_on'
  | 'turned_off'
  | 'new_codes';

export interface ChangeDetail {
  /** What you told the app's assistant, as far as it is kept (`saidToKeep`). */
  said?: string;
  /** Which AI chose it, how sure it was from 0 to 1, and why. */
  model?: string;
  confidence?: number;
  reason?: string;
  /** A run's counts, by what they count. */
  counts?: Record<string, number>;
}

export interface Change {
  /** Goes up with every change. */
  id: number;
  at: IsoDateTime;
  /** The same for everything one action did. */
  request: string | null;
  who: ChangeWho;
  byName: string | null;
  what: ChangeWhat;
  kind: ChangeKind;
  item: Id | null;
  /** What it was called then. */
  title: string | null;
  /**
   * Each field that changed: what it was, and what it became. A changed amount has its
   * currency beside it, changed or not. Of a card's code, PIN and notes it only says
   * "set" or "another".
   */
  fields: Record<string, [before: unknown, after: unknown]>;
  detail: ChangeDetail | null;
}

/** GET /v1/changes?before=&who=&kind=&item=&q=, newest first. `kind` can be several with commas. */
export interface ChangesResponse {
  changes: Change[];
  /** Send it as `before` for older ones; null when there are none. */
  next: number | null;
}

/** Days the record goes back. */
export const CHANGE_DAYS = 180;

/** What the app sends along with a change its assistant makes. */
export const BY_HEADER = 'x-passbook-by';
/** The sentence you gave it, percent-encoded. */
export const SAID_HEADER = 'x-passbook-said';
/** Longest of it that is kept, in characters. */
const SAID_MAX = 300;
/** Words a secret comes with. It can stand anywhere in the sentence, also spelled out. */
const SECRET =
  /\b(?:pins?|pass ?(?:codes?|words?)|codes?|cvv|cvc|otp|gift ?cards?|(?:card|account|routing) numbers?)\b/i;
/** More digits than an amount has, however they are grouped. */
const LONG_NUMBER = /\d(?:[ -]?\d){7,}/g;
const DAY = /^(?:\d{4}-\d\d?-\d\d?|\d\d?-\d\d?-\d{4})$/;

/**
 * What the record keeps of a sentence the assistant was told, or null for nothing: the
 * record is shown for months and goes into the backups. A sentence about a gift card or
 * pass isn't kept at all where that card is saved (the Worker's noteAssistant).
 */
export function saidToKeep(said: string): string | null {
  if (SECRET.test(said)) return null;
  const plain = said.replace(LONG_NUMBER, (n) => (DAY.test(n) ? n : '•••'));
  // By whole characters: half an emoji can't be encoded.
  return Array.from(plain).slice(0, SAID_MAX).join('');
}
/** A Worker that keeps a record says so with every answer: an older one refuses the two above in a browser. */
export const RECORD_HEADER = 'x-passbook-record';
