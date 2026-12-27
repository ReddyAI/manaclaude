import * as Crypto from 'expo-crypto';

/**
 * Seals a gift card's PIN on the phone, as a password manager does: a key made
 * from the recovery code (HKDF-SHA256), then AES-256-GCM with the pass's id as
 * additional data, so a sealed PIN can't be put on another card. The backend
 * only ever gets the sealed text.
 */

/** A key and the short name a sealed PIN carries, to know which code it takes. */
export interface PinKey {
  id: string;
  /** 32 bytes in Base64. */
  key: string;
}

/** Longest PIN. Each one is filled up to this before it is sealed, so its length can't be seen. */
export const PIN_LONGEST = 32;
/** Printable, without the characters of other alphabets. */
export const PIN_TEXT = /^[\x20-\x7E]+$/;

const VERSION = '1';
const BLOCK = 64;

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));

function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** RFC 2104. Expo's crypto has the hash, but neither this nor HKDF. */
async function hmac(key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const block = new Uint8Array(BLOCK);
  block.set(key.length > BLOCK ? await sha256(join(key)) : key);
  const inner = await sha256(
    join(
      block.map((b) => b ^ 0x36),
      message,
    ),
  );
  return sha256(
    join(
      block.map((b) => b ^ 0x5c),
      inner,
    ),
  );
}

/** RFC 5869, with SHA-256. */
export async function hkdf(
  secret: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const made = await hmac(salt, secret);
  let last: Uint8Array = new Uint8Array();
  let out = new Uint8Array();
  for (let i = 1; out.length < length; i += 1) {
    last = await hmac(made, join(last, info, Uint8Array.of(i)));
    out = join(out, last);
  }
  return out.slice(0, length);
}

const SALT = ascii('passbook gift card pins');

/** The key a recovery code stands for: the same one on every phone. */
export async function keyFrom(code: Uint8Array): Promise<PinKey> {
  const [key, id] = await Promise.all([
    hkdf(code, SALT, ascii('key'), 32),
    hkdf(code, SALT, ascii('id'), 4),
  ]);
  return { id: hex(id), key: btoa(text(key)) };
}

/** Which key a sealed PIN takes. */
export const keyIdOf = (sealed: string): string => sealed.split('.')[1] ?? '';

export async function sealPin(pin: string, passId: string, { id, key }: PinKey): Promise<string> {
  const sealed = await Crypto.aesEncryptAsync(
    ascii(pin.padEnd(PIN_LONGEST, '\0')),
    await Crypto.AESEncryptionKey.import(key, 'base64'),
    { additionalData: ascii(passId) },
  );
  return `${VERSION}.${id}.${await sealed.combined('base64')}`;
}

/** Throws when it was sealed with another key, for another pass, or was changed since. */
export async function openPin(sealed: string, passId: string, key: PinKey): Promise<string> {
  const [version, id, data] = sealed.split('.');
  if (version !== VERSION || id !== key.id || !data) throw new Error('Sealed in another way.');
  const plain = await Crypto.aesDecryptAsync(
    Crypto.AESSealedData.fromCombined(data),
    await Crypto.AESEncryptionKey.import(key.key, 'base64'),
    { additionalData: ascii(passId) },
  );
  return text(plain).replace(/\0+$/, '');
}

/** The bits of a new recovery code. */
export const newCode = (bytes: number): Uint8Array => Crypto.getRandomBytes(bytes);
