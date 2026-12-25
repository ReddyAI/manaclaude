import type { PassCodeFormat, PassCodeKind } from '@manaclaude/shared';
import { canEncodeCode128 } from './code128';

/**
 * The kinds of barcode a card can carry, besides the Code 128 barcode and the
 * QR code: what each is called, what it can hold, and which of those two comes
 * closest for an app or a backend that doesn't know the kind.
 */

/** How a pass's code is shown. */
export type CodeShape = PassCodeFormat | PassCodeKind;

export const SHAPE_LABEL: Record<CodeShape, string> = {
  code128: 'Barcode',
  qr: 'QR code',
  none: 'Text only',
  ean13: 'EAN-13',
  ean8: 'EAN-8',
  upca: 'UPC-A',
  upce: 'UPC-E',
  code39: 'Code 39',
  code93: 'Code 93',
  codabar: 'Codabar',
  itf: 'ITF',
  pdf417: 'PDF417',
  aztec: 'Aztec',
  datamatrix: 'Data Matrix',
};

/** Squares and stacks of lines; every other kind is one line of bars. */
const TWO_WAY: ReadonlySet<PassCodeKind> = new Set(['pdf417', 'aztec', 'datamatrix']);

/** "EAN-13 barcode", "Aztec code", as in a sentence. */
export function kindName(kind: PassCodeKind): string {
  return `${SHAPE_LABEL[kind]} ${TWO_WAY.has(kind) ? 'code' : 'barcode'}`;
}

/** The kind an app or a backend that doesn't know this one can draw. */
export function closestFormat(kind: PassCodeKind): 'code128' | 'qr' {
  return TWO_WAY.has(kind) ? 'qr' : 'code128';
}

/** How a pass keeps the shape it's shown in: its kind, and the closest format for older apps. */
export function splitShape(shape: CodeShape): {
  codeFormat: PassCodeFormat;
  codeKind: PassCodeKind | null;
} {
  if (shape === 'code128' || shape === 'qr' || shape === 'none')
    return { codeFormat: shape, codeKind: null };
  return { codeFormat: closestFormat(shape), codeKind: shape };
}

const DIGITS_ONLY: ReadonlySet<PassCodeKind> = new Set(['ean13', 'ean8', 'upca', 'upce', 'itf']);

/** The code as the kind holds it: a number printed in groups loses its spaces. */
export function tidyCode(kind: PassCodeKind | null, code: string): string {
  const text = code.trim();
  return kind !== null && DIGITS_ONLY.has(kind) ? text.replace(/\s+/g, '') : text;
}

/** The last digit of a shop barcode, worked out from the ones before it. */
export function checkDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1)
    sum += Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** The 11 digits a short UPC-E number stands for: its number system and 6 digits. */
function longUpc(short: string): string {
  const [n, a, b, c, d, e, last] = short as unknown as string[];
  if (last! <= '2') return `${n}${a}${b}${last}0000${c}${d}${e}`;
  if (last === '3') return `${n}${a}${b}${c}00000${d}${e}`;
  if (last === '4') return `${n}${a}${b}${c}${d}00000${e}`;
  return `${n}${a}${b}${c}${d}${e}0000${last}`;
}

/** What to fix when the length of a shop barcode is wrong, or its last digit. */
function shopProblem(kind: 'ean13' | 'ean8' | 'upca', code: string, length: number): string | null {
  // The card's number may be typed without its last digit: the drawing adds it.
  if (!/^\d+$/.test(code) || (code.length !== length && code.length !== length - 1))
    return `${kind === 'upca' ? 'A' : 'An'} ${kindName(kind)} holds ${length} digits.`;
  if (code.length === length && checkDigit(code.slice(0, -1)) !== Number(code.at(-1)))
    return "The last digit doesn't fit the others. Check the number.";
  return null;
}

const MAX_BYTES = 1000;

/** Why this kind can't hold this code, or null when it can. The code is not empty. */
export function codeProblem(kind: PassCodeKind, typed: string): string | null {
  const code = tidyCode(kind, typed);
  switch (kind) {
    case 'ean13':
      return shopProblem(kind, code, 13);
    case 'ean8':
      return shopProblem(kind, code, 8);
    case 'upca':
      return shopProblem(kind, code, 12);
    case 'upce': {
      if (!/^(\d{6}|[01]\d{6,7})$/.test(code)) return 'A UPC-E barcode holds 6 to 8 digits.';
      const fits = code.length < 8 || checkDigit(longUpc(code.slice(0, 7))) === Number(code[7]);
      return fits ? null : "The last digit doesn't fit the others. Check the number.";
    }
    case 'itf':
      return /^(\d\d)+$/.test(code) ? null : 'An ITF barcode holds an even number of digits.';
    case 'codabar':
      return /^([A-D][\d$:/.+-]+[A-D]|[\d$:/.+-]+)$/i.test(code)
        ? null
        : 'A Codabar barcode holds digits and the signs - $ : / . + only.';
    case 'code39':
    case 'code93':
      return canEncodeCode128(code)
        ? null
        : `A ${kindName(kind)} holds plain letters, digits and symbols only.`;
    case 'pdf417':
    case 'aztec':
    case 'datamatrix':
      return new TextEncoder().encode(code).length <= MAX_BYTES
        ? null
        : `Too long for ${kind === 'aztec' ? 'an' : 'a'} ${kindName(kind)}.`;
  }
}
