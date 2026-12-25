/**
 * Gift cards and passes: GET /v1/passes, PUT /v1/passes/:id and
 * DELETE /v1/passes/:id. A pass is saved whole under the id the app chose,
 * so sending the same request again after a lost answer changes nothing
 * twice. Passes are not part of GET /v1/dataset.
 *
 * No PIN or security code is kept: a gift card's PIN spends its money.
 */
import type { CurrencyCode, Id, IsoDateTime, LocalDate, MinorUnits } from '../model/common';

export type PassKind = 'gift_card' | 'membership' | 'loyalty' | 'ticket' | 'other';

/** How the code is drawn for a scanner. 'none' shows it as text only. */
export type PassCodeFormat = 'qr' | 'code128' | 'none';

/** The other kinds of barcode a card can carry, one-line ones first. */
export const PASS_CODE_KINDS = [
  'ean13',
  'ean8',
  'upca',
  'upce',
  'code39',
  'code93',
  'codabar',
  'itf',
  'pdf417',
  'aztec',
  'datamatrix',
] as const;
export type PassCodeKind = (typeof PASS_CODE_KINDS)[number];

/** One change to a gift card's balance. */
export interface PassEntry {
  /** Chosen by the app; unique within the pass. */
  id: string;
  date: LocalDate;
  /** Negative for money spent, positive for money added. */
  amount: MinorUnits;
  note: string | null;
}

export interface Pass {
  id: Id;
  kind: PassKind;
  name: string;
  merchant: string | null;
  /** Set together with `startingBalance`. */
  currency: CurrencyCode | null;
  /** The balance before any entry; null when the pass holds no money. */
  startingBalance: MinorUnits | null;
  /** Oldest first, as the app sent them. */
  entries: PassEntry[];
  /** The text the barcode or QR code holds, or a number to show. */
  code: string | null;
  codeFormat: PassCodeFormat;
  /** The kind the card really carries. `codeFormat` is then the nearest one an older app can draw. */
  codeKind?: PassCodeKind | null;
  expiresOn: LocalDate | null;
  notes: string | null;
  archived: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** GET /v1/passes: every pass, archived ones included, newest first. */
export interface PassesResponse {
  passes: Pass[];
}

/**
 * PUT /v1/passes/:id: the whole pass. 409 `pass_balance_negative` when the
 * starting balance plus every entry is below 0.
 */
export type PassBody = Omit<Pass, 'id' | 'createdAt' | 'updatedAt'>;

/** 201 when made, 200 when replaced. */
export interface PassResponse {
  pass: Pass;
  created: boolean;
}

/** DELETE /v1/passes/:id: the same answer shape whether or not it was there. */
export interface PassDeleteResponse {
  deleted: boolean;
}

/** What is left on a gift card: the starting balance plus every entry; null without a balance. */
export function passBalance(pass: Pick<Pass, 'startingBalance' | 'entries'>): MinorUnits | null {
  if (pass.startingBalance === null) return null;
  return pass.entries.reduce((sum, e) => sum + e.amount, pass.startingBalance);
}
