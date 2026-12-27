/**
 * The recovery code of the gift card PINs: 128 random bits, written as 28
 * letters. Letters alone, so that nobody has to change keyboards, and without
 * I and O, which look like digits.
 */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const BASE = BigInt(LETTERS.length);
const LENGTH = 28;
const GROUP = 4;
export const CODE_BYTES = 16;
const LIMIT = 1n << 128n;

/** "ABCD EFGH ...", seven groups of four. */
export function writeCode(bytes: Uint8Array): string {
  let value = bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);
  let text = '';
  for (let i = 0; i < LENGTH; i += 1) {
    text = LETTERS[Number(value % BASE)] + text;
    value /= BASE;
  }
  return codeGroups(text).join(' ');
}

/** The groups of a code as written, for showing them apart. */
export const codeGroups = (code: string): string[] =>
  code.replaceAll(' ', '').match(new RegExp(`.{1,${GROUP}}`, 'g')) ?? [];

/** The bits of a code as somebody typed it, or null when it can't be one. */
export function readCode(typed: string): Uint8Array | null {
  const text = typed.toUpperCase().replace(/[\s-]/g, '');
  if (text.length !== LENGTH) return null;
  let value = 0n;
  for (const letter of text) {
    const at = LETTERS.indexOf(letter);
    if (at < 0) return null;
    value = value * BASE + BigInt(at);
  }
  if (value >= LIMIT) return null;
  const bytes = new Uint8Array(CODE_BYTES);
  for (let i = CODE_BYTES - 1; i >= 0; i -= 1) {
    bytes[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return bytes;
}
