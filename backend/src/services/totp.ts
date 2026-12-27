/**
 * Codes from an authenticator app: RFC 6238 over HMAC-SHA-1, six digits, a new
 * one every 30 seconds. These are the values Google Authenticator, Microsoft
 * Authenticator, Authy and the like assume when a key names none.
 */

export const STEP_SECONDS = 30;
const DIGITS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** A new key: 160 bits, the length RFC 4226 asks for, in the base32 that people type. */
export function newTotpKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return toBase32(bytes);
}

export function toBase32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let held = 0;
  for (const byte of bytes) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(held >> bits) & 31]!;
    }
    held &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(held << (5 - bits)) & 31]!;
  return out;
}

export function fromBase32(text: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let bits = 0;
  let held = 0;
  for (const letter of text.toUpperCase().replace(/[\s=-]/g, '')) {
    const value = BASE32.indexOf(letter);
    if (value < 0) throw new Error('Not base32.');
    held = (held << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((held >> bits) & 255);
    }
    held &= (1 << bits) - 1;
  }
  return new Uint8Array(out);
}

export const stepAt = (now: Date) => Math.floor(now.getTime() / 1000 / STEP_SECONDS);

/** The code of one 30-second step. */
export async function totpCode(key: string, step: number, digits = DIGITS): Promise<string> {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(step));
  const hmac = await crypto.subtle.importKey(
    'raw',
    fromBase32(key),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const mac = new DataView(await crypto.subtle.sign('HMAC', hmac, counter.buffer));
  const at = mac.getUint8(19) & 15;
  const number = mac.getUint32(at) & 0x7fffffff;
  return String(number % 10 ** digits).padStart(digits, '0');
}

/**
 * The step a code belongs to: now's, or the one before or after it, for a clock
 * that is a little off. Null when it is none of theirs.
 */
export async function stepOfCode(key: string, code: string, now: Date): Promise<number | null> {
  const current = stepAt(now);
  for (const step of [current, current - 1, current + 1])
    if ((await totpCode(key, step)) === code) return step;
  return null;
}

/** What the QR code holds, and what opens an authenticator app on the same phone. */
export function totpUri(key: string): string {
  return `otpauth://totp/Passbook:owner?secret=${key}&issuer=Passbook`;
}
