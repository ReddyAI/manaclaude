import type { CurrencyCode, Id, LocalDate, MinorUnits } from './common';
import type { TransactionKind } from './transaction';

/** A stretch of days that moves with the calendar, so a saved view stays current. */
export const FILTER_PERIODS = [
  'this_month',
  'last_month',
  'last_30_days',
  'last_90_days',
  'this_year',
  'last_year',
] as const;

export type FilterPeriod = (typeof FILTER_PERIODS)[number];

export const FILTER_FLAGS = [
  'pending',
  'unreviewed',
  'filed',
  'receipt',
  'excluded',
  'edited',
  'spending',
  'income',
] as const;

/**
 * Only transactions that are still pending, need a look (`unreviewed`), were
 * filed by the app without one, have a receipt, are left out of reports, or
 * were changed by hand. The last two are what reports count as spending or as
 * income; with both set, either will do.
 */
export type FilterFlag = (typeof FILTER_FLAGS)[number];

/**
 * Which transactions a list shows. An empty list or null leaves that part
 * open; the parts that are set must all match.
 */
export interface TransactionFilter {
  /** Words to look for in the name, the bank's text, the category, tags, notes and account. */
  text: string;
  /** Takes the place of `from` and `to`. */
  period: FilterPeriod | null;
  /** First and last day, both included. */
  from: LocalDate | null;
  to: LocalDate | null;
  accountIds: Id[];
  /** `UNCATEGORIZED` stands for transactions without one. */
  categoryIds: Id[];
  tagIds: Id[];
  /** Exact names, such as one merchant's. */
  names: string[];
  kinds: TransactionKind[];
  direction: 'out' | 'in' | null;
  /** The size of the amount without its sign, in `currency`, both ends included. */
  min: MinorUnits | null;
  max: MinorUnits | null;
  currency: CurrencyCode;
  flags: FilterFlag[];
}

/** A named filter kept above the Transactions list. Only the parts that are set are stored. */
export interface SavedView {
  id: Id;
  name: string;
  filter: Partial<TransactionFilter>;
}
