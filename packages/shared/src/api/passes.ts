/**
 * Gift cards and passes: GET /v1/passes, PUT /v1/passes/:id and
 * DELETE /v1/passes/:id. A pass is saved whole under the id the app chose,
 * so sending the same request again after a lost answer changes nothing
 * twice. Passes are not part of GET /v1/dataset.
 *
 * A gift card's PIN spends its money, so it is kept only sealed: the phone
 * encrypts it with a key the Worker never gets (`sealedPin`).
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

/**
 * A sealed PIN: a version, which recovery code its key came from, and 60 bytes
 * of AES-256-GCM (nonce, 32 bytes of text, tag) in Base64. Every one is equally
 * long, so not even the PIN's length can be seen.
 */
const SEALED_PIN = /^1\.[0-9a-f]{8}\.[A-Za-z0-9+/]{80}$/;

/** True for a PIN the phone sealed, so that a readable one is never taken for it. */
export const isSealedPin = (text: string): boolean => SEALED_PIN.test(text);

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
  /**
   * A gift card's PIN, sealed on the phone. Only that phone, or one the
   * recovery code was typed on, can read it. A save without this field keeps
   * the PIN there is, so an app that doesn't know it can't lose it; null
   * takes it off.
   */
  sealedPin?: string | null;
  expiresOn: LocalDate | null;
  notes: string | null;
  archived: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** GET /v1/passes: every pass, archived ones included, newest first. */
export interface PassesResponse {
  passes: Pass[];
  /** This Worker keeps a gift card's sealed PIN. One from before it leaves this out, and refuses one. */
  keepsPins?: boolean;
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
