import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * What the app uses of expo-crypto, done by Node: real SHA-256 and real
 * AES-256-GCM, so that what one test seals another reader could open.
 * `jest.mock('expo-crypto', () => require('<...>/test/cryptoMock').cryptoMock)`
 */
type Input = string | Uint8Array;
const bytes = (input: Input) =>
  typeof input === 'string' ? Buffer.from(input, 'base64') : Buffer.from(input);

class Key {
  constructor(readonly raw: Buffer) {}
  static import = async (text: string, encoding: 'base64' | 'hex') =>
    new Key(Buffer.from(text, encoding));
}

class Sealed {
  constructor(readonly all: Buffer) {}
  static fromCombined = (all: Input) => new Sealed(bytes(all));
  combined = async (encoding?: 'base64') =>
    encoding === 'base64' ? this.all.toString('base64') : new Uint8Array(this.all);
}

export const cryptoMock = {
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: async (_: string, data: Uint8Array) => {
    const out = createHash('sha256').update(data).digest();
    return new Uint8Array(out).buffer;
  },
  getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)),
  AESEncryptionKey: Key,
  AESSealedData: Sealed,
  aesEncryptAsync: async (plain: Input, key: Key, options: { additionalData: Input }) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key.raw, iv);
    cipher.setAAD(bytes(options.additionalData));
    const text = Buffer.concat([cipher.update(bytes(plain)), cipher.final()]);
    return new Sealed(Buffer.concat([iv, text, cipher.getAuthTag()]));
  },
  aesDecryptAsync: async (sealed: Sealed, key: Key, options: { additionalData: Input }) => {
    const { all } = sealed;
    const open = createDecipheriv('aes-256-gcm', key.raw, all.subarray(0, 12));
    open.setAAD(bytes(options.additionalData));
    open.setAuthTag(all.subarray(-16));
    return new Uint8Array(Buffer.concat([open.update(all.subarray(12, -16)), open.final()]));
  },
};
