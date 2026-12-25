import type { CurrencyCode, Id, LocalDate, MinorUnits } from './common';

export type RecurringFrequency =
  'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual';

/** Rocket Money-style decision on a subscription. */
export type SubscriptionDecision = 'keep' | 'cancel' | 'review';

export interface RecurringPricePoint {
  date: LocalDate;
  /** Signed like the transactions (negative for bills). */
  amount: MinorUnits;
}

/** What the nightly run reads from a bill's charges and you can set yourself. */
export type RecurringHandField = 'frequency' | 'expectedAmount' | 'nextDueDate' | 'isVariable';

/**
 * A field you set by hand, and the day you did. An amount or a date holds until
 * the next charge after that day; how often it comes, and whether the amount
 * changes, hold for good.
 */
export interface RecurringHandEdit {
  field: RecurringHandField;
  on: LocalDate;
}

/** Charges you tied to a bill by name: every one the bank calls that, now and later. */
export interface ChargeMatch {
  /** The bank's name for it, cleaned: see merchantKey. */
  name: string;
  /** Only charges of about this much, within a quarter. Every amount when it isn't there. */
  about?: MinorUnits;
}

export interface RecurringItem {
  id: Id;
  name: string;
  merchantId: Id | null;
  categoryId: Id | null;
  accountId: Id | null;
  kind: 'bill' | 'subscription' | 'income' | 'transfer';
  frequency: RecurringFrequency;
  /** Expected amount of the next charge, signed (negative = money out). */
  expectedAmount: MinorUnits;
  currency: CurrencyCode;
  /** Bills that vary (electricity) set this; the UI shows "about". */
  isVariable: boolean;
  lastDate: LocalDate | null;
  nextDueDate: LocalDate | null;
  status: 'active' | 'paused' | 'cancelled';
  decision: SubscriptionDecision | null;
  /** Past charges, oldest first. Used for price-increase alerts. */
  priceHistory: RecurringPricePoint[];
  detectedBy: 'ai' | 'rule' | 'user';
  aiConfidence: number | null;
  edits?: RecurringHandEdit[];
  /** Names its charges go by, besides its own. */
  matches?: ChargeMatch[];
}
