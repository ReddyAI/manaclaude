import type { CurrencyCode, Id, LocalDate, MinorUnits, Timestamps } from './common';
import { ACTIVE_TRANSFER_LINK_STATUSES, type TransferLinkStatus } from './transaction';

/**
 * - offer: a clipped card offer or another credit from the card company
 * - refund: from the shop
 * - cash_back: what a card pays you for using it
 */
export type MoneyBackKind = 'offer' | 'refund' | 'cash_back';

export const MONEY_BACK_KINDS: readonly MoneyBackKind[] = ['offer', 'refund', 'cash_back'];

/**
 * The same as for a transfer, and `expected` for money you know will come: you
 * said so on the purchase, and nothing has arrived for it yet.
 */
export type MoneyBackStatus = 'expected' | TransferLinkStatus;

/** Statuses in which the money has come and lowers what the purchase cost. */
export const ACTIVE_MONEY_BACK_STATUSES: readonly MoneyBackStatus[] = ACTIVE_TRANSFER_LINK_STATUSES;

/**
 * Money that came back for a purchase: the card takes the whole price and the
 * offer, the refund or the cash back comes later as an entry of its own. A
 * purchase can have several, an entry belongs to one purchase. Both ids are
 * those of a whole entry, never of a line of a split.
 */
export interface MoneyBack extends Timestamps {
  id: Id;
  /**
   * The purchase. Null when the money belongs to none: cash back you took out
   * of a card, or an entry you said is for no purchase (`rejected`), so it is
   * never asked about again.
   */
  purchaseId: Id | null;
  /** The entry the money came in with; null while it is only expected. */
  creditId: Id | null;
  kind: MoneyBackKind;
  status: MoneyBackStatus;
  /** Positive, in the currency of the card. */
  amount: MinorUnits;
  currency: CurrencyCode;
  /** 0 to 1, how good the match was. Null for what you said yourself. */
  matchScore: number | null;
  matchedBy: 'matcher' | 'user';
  /**
   * What you had said would come, on a row that this money arrived for. When the
   * two are unlinked, that much is expected again.
   */
  expectedAmount?: MinorUnits | null;
}

/** Cash back on purchases of one category. */
export interface CashBackRate {
  categoryId: Id;
  /** "3" or "1.5". */
  percent: string;
  /** Purchases above this in one calendar year earn the card's rate for the rest. */
  yearlyLimit?: MinorUnits;
}

/** What a card gives back, as you typed it on the card's page. */
export interface CardRewards {
  rates: CashBackRate[];
  /** On every purchase no other rate covers. */
  rest?: string;
  /** Purchases from this day on are counted. */
  since: LocalDate;
}
