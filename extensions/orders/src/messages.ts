import type { LocalDate, OrderImportItem, OrderSource } from '@manaclaude/shared';
import type { ProblemKind } from './shop';

/** From the script in the shop's tab to the background, one at a time: each waits for its answer. */
export type PageMessage = { shop: OrderSource } & (
  | { type: 'page/job' }
  | { type: 'page/pause' }
  | { type: 'page/progress'; done: number; total: number | null }
  | { type: 'page/orders'; orders: OrderImportItem[]; keys: string[] }
  | { type: 'page/end'; problem: ProblemKind | null; unread: number; outline: string | null }
);

export interface Job {
  from: LocalDate;
  to: LocalDate;
  known: string[];
  /** Target only: the key its own pages send. null until the tab has sent one. */
  apiKey: string | null;
}

/** `job` answers page/job. `end` tells the script to leave: Stop was pressed, or sending failed. */
export interface PageReply {
  job?: Job;
  end?: boolean;
}

export type Period = '30-days' | '90-days' | 'this-year' | 'last-year';

/** From the popup. */
export type PopupMessage =
  | { type: 'popup/connect'; code: string }
  | { type: 'popup/disconnect' }
  | { type: 'popup/start'; shop: OrderSource; period: Period; again: boolean }
  | { type: 'popup/stop'; shop: OrderSource }
  /** Signed in, in the tab. For a shop whose page didn't load again by itself. */
  | { type: 'popup/go-on'; shop: OrderSource }
  | { type: 'popup/daily'; on: boolean };

export interface PopupReply {
  /** A plain sentence when it didn't work. */
  error: string | null;
}
