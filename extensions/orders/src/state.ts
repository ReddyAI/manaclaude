import type { LocalDate, OrderImportResponse, OrderSource } from '@manaclaude/shared';
import type { Connection } from './connection';
import type { Period } from './messages';
import type { ProblemKind } from './shop';

/**
 * What the extension keeps. `local` stays on this computer; `session` is gone
 * when Chrome closes. Neither can be read by the scripts in the shops' tabs.
 */

export interface Counts {
  sent: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
}

export const NO_COUNTS: Counts = { sent: 0, matched: 0, ambiguous: 0, unmatched: 0 };

export function addCounts(a: Counts, sent: number, b: OrderImportResponse): Counts {
  return {
    sent: a.sent + sent,
    matched: a.matched + b.matched,
    ambiguous: a.ambiguous + b.ambiguous,
    unmatched: a.unmatched + b.unmatched,
  };
}

export interface Run {
  shop: OrderSource;
  tabId: number;
  from: LocalDate;
  to: LocalDate;
  /** Started from the popup; a daily run never takes the screen. */
  byHand: boolean;
  /** Read orders that were sent before as well. */
  again: boolean;
  /** When the tab last said something, in ms. */
  lastSeen: number;
  /** How often the script was put into the tab. */
  tries: number;
  /** Waits for the person to sign in, in the tab. */
  signIn: boolean;
  done: number;
  total: number | null;
  counts: Counts;
}

/** A tab that said nothing for this long is not reading any more. */
const SILENT_MS = 2 * 60_000;

export const isRunning = (run: Run | null, now = Date.now()): boolean =>
  run !== null && (run.signIn || now - run.lastSeen < SILENT_MS);

export interface Last {
  at: string;
  counts: Counts;
  unread: number;
  problem: ProblemKind | null;
  /** When sending failed: why, in a sentence. */
  sending: string | null;
  outline: string | null;
}

export interface Saved {
  connection: Connection | null;
  daily: boolean;
  last: Partial<Record<OrderSource, Last>>;
}

/** Remembered order numbers per shop; the oldest go first. */
const KNOWN_MAX = 8000;

export async function getConnection(): Promise<Connection | null> {
  const { connection } = await chrome.storage.local.get<{ connection?: Connection }>('connection');
  return connection ?? null;
}

export async function getSaved(): Promise<Saved> {
  const all = await chrome.storage.local.get<Record<string, unknown>>([
    'connection',
    'daily',
    'last:amazon',
    'last:target',
  ]);
  return {
    connection: (all.connection as Connection | undefined) ?? null,
    daily: all.daily === true,
    last: {
      amazon: all['last:amazon'] as Last | undefined,
      target: all['last:target'] as Last | undefined,
    },
  };
}

export async function getRun(shop: OrderSource): Promise<Run | null> {
  const key = `run:${shop}`;
  const found = await chrome.storage.session.get<Record<string, Run | undefined>>(key);
  return found[key] ?? null;
}

export async function setRun(shop: OrderSource, run: Run | null): Promise<void> {
  const key = `run:${shop}`;
  if (run) await chrome.storage.session.set({ [key]: run });
  else await chrome.storage.session.remove(key);
}

export async function getKnown(shop: OrderSource): Promise<string[]> {
  const key = `known:${shop}`;
  const found = await chrome.storage.local.get<Record<string, string[] | undefined>>(key);
  return found[key] ?? [];
}

export async function addKnown(shop: OrderSource, keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  const known = [...new Set([...(await getKnown(shop)), ...keys])];
  await chrome.storage.local.set({ [`known:${shop}`]: known.slice(-KNOWN_MAX) });
}

const two = (n: number) => String(n).padStart(2, '0');

export function periodDays(period: Period, now = new Date()): { from: LocalDate; to: LocalDate } {
  const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const year = now.getFullYear();
  if (period === 'last-year') return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  if (period === 'this-year') return { from: `${year}-01-01`, to: day(now) };
  const back = period === '30-days' ? 30 : 90;
  return { from: day(new Date(year, now.getMonth(), now.getDate() - back)), to: day(now) };
}
