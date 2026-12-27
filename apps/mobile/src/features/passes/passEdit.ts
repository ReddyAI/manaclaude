import {
  daysBetween,
  formatShortDate,
  parseDateWithFormat,
  parseMoneyInput,
  passBalance,
  type CurrencyCode,
  type LocalDate,
  type Pass,
  type PassBody,
  type PassEntry,
  type PassKind,
} from '@manaclaude/shared';
import { signedAmountText } from '../accounts/accountEdit';
import { canEncodeCode128 } from './code128';
import { codeProblem, splitShape, tidyCode, type CodeShape } from './codeKinds';
import { PIN_LONGEST, PIN_TEXT } from './pin/cipher';
import { encodeQr } from './qr';

/**
 * Making and changing gift cards and passes. The form keeps text as typed;
 * `checkPass` turns it into the body of PUT /v1/passes/:id, or says what to
 * fix. Amounts are minor units, as everywhere.
 */

export const KINDS: readonly PassKind[] = ['gift_card', 'membership', 'loyalty', 'ticket', 'other'];

export const KIND_LABEL: Record<PassKind, string> = {
  gift_card: 'Gift card',
  membership: 'Membership',
  loyalty: 'Loyalty',
  ticket: 'Ticket',
  other: 'Other',
};

/** Section titles on the list. */
export const KIND_PLURAL: Record<PassKind, string> = {
  gift_card: 'Gift cards',
  membership: 'Memberships',
  loyalty: 'Loyalty cards',
  ticket: 'Tickets',
  other: 'Other passes',
};

export const LIMITS = {
  name: 80,
  merchant: 80,
  code: 500,
  notes: 1000,
  entryNote: 200,
  entries: 500,
} as const;

/** Days before expiry when a pass starts to show a warning. */
export const EXPIRY_WARNING_DAYS = 30;

export interface PassDraft {
  kind: PassKind;
  name: string;
  merchant: string;
  code: string;
  shape: CodeShape;
  /** Gift cards only, as typed. */
  startingBalance: string;
  currency: CurrencyCode;
  /** "YYYY-MM-DD", or empty for none. */
  expiresOn: string;
  notes: string;
  /** Gift cards only: a new PIN as typed. The one that is saved is never filled in. */
  pin: string;
  /** The PIN that is saved goes with this save. */
  pinGone: boolean;
}

export function newPassDraft(currency: CurrencyCode): PassDraft {
  return {
    kind: 'gift_card',
    name: '',
    merchant: '',
    code: '',
    shape: 'code128',
    startingBalance: '',
    currency,
    expiresOn: '',
    notes: '',
    pin: '',
    pinGone: false,
  };
}

export function draftFromPass(pass: Pass, fallbackCurrency: CurrencyCode): PassDraft {
  const currency = pass.currency ?? fallbackCurrency;
  return {
    kind: pass.kind,
    name: pass.name,
    merchant: pass.merchant ?? '',
    code: pass.code ?? '',
    shape: pass.codeKind ?? pass.codeFormat,
    startingBalance:
      pass.startingBalance === null ? '' : signedAmountText(pass.startingBalance, currency),
    currency,
    expiresOn: pass.expiresOn ?? '',
    notes: pass.notes ?? '',
    pin: '',
    pinGone: false,
  };
}

export type PassField =
  'name' | 'merchant' | 'code' | 'startingBalance' | 'expiresOn' | 'notes' | 'pin';

export interface PassCheck {
  /** Null while something has to be fixed. A PIN that was typed isn't in it: that is sealed first. */
  body: PassBody | null;
  problems: Partial<Record<PassField, string>>;
}

export function isRealDate(s: string): boolean {
  return parseDateWithFormat(s, 'YYYY-MM-DD') === s;
}

/**
 * Checks the form. `existing` is the pass being changed: its entries and
 * archived flag are kept as they are.
 */
export function checkPass(draft: PassDraft, existing: Pass | null): PassCheck {
  const problems: PassCheck['problems'] = {};
  const name = draft.name.trim();
  if (!name) problems.name = 'Give it a name, for example the shop.';
  else if (name.length > LIMITS.name) problems.name = `At most ${LIMITS.name} characters.`;

  const merchant = draft.merchant.trim();
  if (merchant.length > LIMITS.merchant)
    problems.merchant = `At most ${LIMITS.merchant} characters.`;

  const { shape } = draft;
  const { codeFormat, codeKind } = splitShape(shape);
  const code = tidyCode(codeKind, draft.code);
  if (code.length > LIMITS.code) problems.code = `At most ${LIMITS.code} characters.`;
  else if (code === '') {
    if (shape !== 'none') problems.code = 'Type the number under the barcode, or pick Text only.';
  } else if (codeKind !== null) {
    const problem = codeProblem(codeKind, code);
    if (problem) problems.code = problem;
  } else if (shape === 'code128' && !canEncodeCode128(code))
    problems.code = 'A barcode holds plain letters, digits and symbols only. Try QR code.';
  else if (shape === 'qr' && encodeQr(code) === null) problems.code = 'Too long for a QR code.';

  const entries = existing?.entries ?? [];
  let startingBalance: number | null = null;
  if (draft.kind === 'gift_card') {
    const typed = draft.startingBalance.trim();
    if (typed === '') {
      if (entries.length > 0) problems.startingBalance = 'Enter the balance the card started with.';
    } else {
      startingBalance = parseMoneyInput(typed, draft.currency);
      if (startingBalance === null)
        problems.startingBalance = 'Enter a plain amount, for example 50.';
      else if (startingBalance < 0) problems.startingBalance = 'The balance cannot be below 0.';
      else if (passBalance({ startingBalance, entries })! < 0)
        problems.startingBalance = 'What you spent is more than this. Check the amount.';
    }
  } else if (entries.length > 0) {
    problems.startingBalance = 'Only a gift card keeps a balance. Its spends would be lost.';
  }

  const pin = draft.pin.trim();
  const hadPin = !!existing?.sealedPin;
  if (draft.kind !== 'gift_card') {
    if (hadPin && !draft.pinGone) problems.pin = 'Only a gift card keeps a PIN. It would be lost.';
  } else if (pin !== '' && (pin.length > PIN_LONGEST || !PIN_TEXT.test(pin)))
    problems.pin = `Plain letters and digits, at most ${PIN_LONGEST}.`;

  const expiresOn = draft.expiresOn.trim();
  if (expiresOn !== '' && !isRealDate(expiresOn))
    problems.expiresOn = 'Pick a date, or leave it empty.';

  const notes = draft.notes.trim();
  if (notes.length > LIMITS.notes) problems.notes = `At most ${LIMITS.notes} characters.`;

  if (Object.keys(problems).length > 0) return { body: null, problems };
  return {
    body: {
      kind: draft.kind,
      name,
      merchant: merchant || null,
      currency: startingBalance === null ? null : draft.currency,
      startingBalance,
      entries: startingBalance === null ? [] : entries,
      code: code || null,
      codeFormat: code === '' ? 'none' : codeFormat,
      ...(codeKind && { codeKind }),
      // Left out for a card that never had one, because an older backend refuses the field.
      ...(hadPin && { sealedPin: draft.pinGone ? null : existing.sealedPin }),
      expiresOn: expiresOn || null,
      notes: notes || null,
      archived: existing?.archived ?? false,
    },
    problems,
  };
}

/** The pass as a body, to save one change to it. */
export function bodyOf(pass: Pass): PassBody {
  const { id: _id, createdAt: _c, updatedAt: _u, ...body } = pass;
  return body;
}

// ---- Spends and top-ups ----

export type EntryKind = 'spend' | 'add';

export interface EntryDraft {
  amount: string;
  date: string;
  note: string;
}

export interface EntryCheck {
  entry: PassEntry | null;
  problems: Partial<Record<keyof EntryDraft, string>>;
}

/** Checks a spend or a top-up against the card it goes on. */
export function checkEntry(draft: EntryDraft, kind: EntryKind, pass: Pass, id: string): EntryCheck {
  const problems: EntryCheck['problems'] = {};
  const currency = pass.currency ?? 'USD';
  const typed = draft.amount.trim();
  const size = typed === '' ? null : parseMoneyInput(typed, currency);
  if (size === null) problems.amount = 'Enter a plain amount, for example 12.50.';
  else if (size <= 0) problems.amount = 'The amount has to be more than 0.';
  const left = passBalance(pass) ?? 0;
  if (size !== null && size > 0 && kind === 'spend' && size > left)
    problems.amount = 'That is more than is left on the card.';
  const date = draft.date.trim();
  if (!isRealDate(date)) problems.date = 'Pick a date.';
  const note = draft.note.trim();
  if (note.length > LIMITS.entryNote) problems.note = `At most ${LIMITS.entryNote} characters.`;
  if (pass.entries.length >= LIMITS.entries)
    problems.amount = `A card keeps at most ${LIMITS.entries} entries.`;
  if (Object.keys(problems).length > 0 || size === null) return { entry: null, problems };
  return {
    entry: { id, date, amount: kind === 'spend' ? -size : size, note: note || null },
    problems,
  };
}

// ---- Showing a pass ----

export type ExpiryTone = 'ok' | 'soon' | 'past';

export function expiryTone(expiresOn: LocalDate | null, today: LocalDate): ExpiryTone {
  if (expiresOn === null) return 'ok';
  const days = daysBetween(today, expiresOn);
  if (days < 0) return 'past';
  return days <= EXPIRY_WARNING_DAYS ? 'soon' : 'ok';
}

/** "Expires Jan 31, 2028", with the days left once they're few, or "Expired Jan 31, 2028". */
export function expiryText(expiresOn: LocalDate, today: LocalDate): string {
  const when = formatShortDate(expiresOn, '0000-01-01');
  const days = daysBetween(today, expiresOn);
  if (days < 0) return `Expired ${when}`;
  if (days === 0) return 'Expires today';
  if (days === 1) return 'Expires tomorrow';
  return days <= EXPIRY_WARNING_DAYS ? `Expires ${when}, in ${days} days` : `Expires ${when}`;
}

/** Active passes by kind, in the order of KINDS, newest first within a kind. */
export function groupByKind(passes: readonly Pass[]): { kind: PassKind; passes: Pass[] }[] {
  return KINDS.map((kind) => ({ kind, passes: passes.filter((p) => p.kind === kind) })).filter(
    (g) => g.passes.length > 0,
  );
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A new id made on this phone: a prefix and 24 random letters and digits. */
export function newId(prefix: string, random: () => number = Math.random): string {
  let id = `${prefix}_`;
  for (let i = 0; i < 24; i += 1) id += LETTERS[Math.floor(random() * LETTERS.length)];
  return id;
}
