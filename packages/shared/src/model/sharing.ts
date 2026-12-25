import type { Id, LocalDate } from './common';

/**
 * How a cost is divided between you and other people. Equal parts all weigh 1;
 * percentages add up to 100. `mine` is 0 when you paid for others only.
 */
export interface ShareSplit {
  mine: number;
  others: { person: Id; weight: number }[];
}

/** A standing choice: divide everything from one shop, or bought with one card or account. */
export interface SharingRule {
  id: Id;
  on: 'shop' | 'account';
  /** The shop's name as lists show it, or the account's id. */
  match: string;
  split: ShareSplit;
  /** Purchases from this day on. */
  since: LocalDate;
}

/**
 * What you chose about costs shared with other people. Who owes what is not
 * kept here: it is worked out from the transactions (sharing/ledger.ts).
 */
export interface Sharing {
  rules: SharingRule[];
  /** Shared while still pending. Banks change those, so they are divided once they post. */
  waiting: { transactionId: Id; split: ShareSplit }[];
  /** The name on a person's payments, by person, once you said whose it is. */
  paysAs: Record<Id, string[]>;
  /** Transactions that stay yours alone, whatever a rule or a name says. */
  leftAlone: Id[];
}

export const NO_SHARING: Sharing = { rules: [], waiting: [], paysAs: {}, leftAlone: [] };
