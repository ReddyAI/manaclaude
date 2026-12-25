import type { LocalDate, OrderImportItem, OrderSource } from '@manaclaude/shared';

/** What a shop's reader works with. The page script supplies it; tests supply invented answers. */
export interface ShopRun {
  /** The first day to read, and the last. */
  from: LocalDate;
  to: LocalDate;
  /** Charges and orders that were sent before and are finished. */
  known: ReadonlySet<string>;
  get(url: string, init?: RequestInit): Promise<Answer>;
  /** Waits like a person would between two pages. Throws `Stopped` when the person pressed Stop. */
  pause(): Promise<void>;
  progress(done: number, total: number | null): Promise<void>;
  /** Hands orders over. `keys` are remembered once the Worker has them. */
  send(orders: OrderImportItem[], keys: string[]): Promise<void>;
}

export interface Answer {
  /** Where it came from after redirects. */
  url: string;
  status: number;
  text: string;
}

/** How a run ended, for the last line in the popup. */
export interface RunSummary {
  /** Orders whose items couldn't be read. They are tried again next time. */
  unread: number;
  /** What the first of them looked like. */
  evidence: Evidence | null;
}

/** A page, or an answer with data, that couldn't be read. Only its outline is ever kept. */
export type Evidence = Document | object;

export type ProblemKind =
  | 'signed-out'
  /** The shop wants to see that a person is there. */
  | 'robot'
  /** The page isn't built the way this extension knows. */
  | 'changed'
  | 'offline'
  | 'stopped'
  | 'closed'
  | 'worker';

/** Why a run ended early. */
export class Problem extends Error {
  constructor(
    readonly kind: ProblemKind,
    message = kind as string,
    readonly evidence: Evidence | null = null,
  ) {
    super(message);
  }
}

export const SHOPS: readonly OrderSource[] = ['amazon', 'target'];

export const CURRENCY = 'USD';

/** Within what the Worker takes. */
export function tidyTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * The ids of several charges for one order: the amount tells them apart, with
 * a number after a second one of the same amount. Without the day, because a
 * charge that is still in progress can change it.
 */
export function partIds(order: string, amounts: readonly number[]): string[] {
  const seen = new Map<number, number>();
  return amounts.map((amount) => {
    const n = (seen.get(amount) ?? 0) + 1;
    seen.set(amount, n);
    return `${order}/${amount}${n > 1 ? `-${n}` : ''}`;
  });
}
