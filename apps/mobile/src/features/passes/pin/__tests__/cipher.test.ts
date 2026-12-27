import { isSealedPin } from '@manaclaude/shared';
import { hkdf, keyFrom, keyIdOf, openPin, sealPin } from '../cipher';
import { codeGroups, readCode, writeCode } from '../recoveryCode';

jest.mock('expo-crypto', () => require('../../../../../test/cryptoMock').cryptoMock);

const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
/** Invented: sixteen bytes that count up. */
const CODE = Uint8Array.from({ length: 16 }, (_, i) => i * 7 + 3);

describe('the recovery code', () => {
  it('is 28 letters in groups of four, without I and O, and reads back to the same bits', () => {
    for (const bytes of [CODE, new Uint8Array(16), new Uint8Array(16).fill(255)]) {
      const code = writeCode(bytes);
      expect(code).toMatch(/^([A-HJ-NP-Z]{4} ){6}[A-HJ-NP-Z]{4}$/);
      expect(codeGroups(code)).toHaveLength(7);
      expect(readCode(code)).toEqual(bytes);
    }
  });

  it('is read in small letters, with dashes and without spaces', () => {
    const code = writeCode(CODE);
    expect(readCode(` ${code.toLowerCase().replaceAll(' ', '-')} `)).toEqual(CODE);
    expect(readCode(code.replaceAll(' ', ''))).toEqual(CODE);
  });

  it('refuses what is too short, holds other letters or is more than 128 bits', () => {
    const code = writeCode(CODE);
    expect(readCode(code.slice(0, -1))).toBeNull();
    expect(readCode(`I${code.slice(1)}`)).toBeNull();
    expect(readCode(`1${code.slice(1)}`)).toBeNull();
    expect(readCode('ZZZZ '.repeat(7))).toBeNull();
    expect(readCode('')).toBeNull();
  });
});

describe('the key', () => {
  it('follows RFC 5869 (its first and third example)', async () => {
    const secret = hex('0b'.repeat(22));
    expect(
      toHex(await hkdf(secret, hex('000102030405060708090a0b0c'), hex('f0f1f2f3f4f5f6f7f8f9'), 42)),
    ).toBe('3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
    expect(toHex(await hkdf(secret, new Uint8Array(), new Uint8Array(), 42))).toBe(
      '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8',
    );
  });

  it('is the same for a code on every phone, and another one for another code', async () => {
    const key = await keyFrom(CODE);
    expect(await keyFrom(readCode(writeCode(CODE))!)).toEqual(key);
    // Written down so that a later version can't change how keys are made: that would lock every PIN.
    expect(key).toEqual({ id: 'ad4a1d4d', key: '5CheGRyc3TVgEcHxPVLjjaadKJKKdP4vwHEO1C/CAPQ=' });
    expect((await keyFrom(new Uint8Array(16))).key).not.toBe(key.key);
  });
});

describe('a sealed PIN', () => {
  it('opens with its key on its own card, and gives nothing away', async () => {
    const key = await keyFrom(CODE);
    const sealed = await sealPin('4821', 'pass_a', key);
    expect(isSealedPin(sealed)).toBe(true);
    expect(keyIdOf(sealed)).toBe(key.id);
    expect(sealed).not.toContain('4821');
    // As long as any other, so nobody sees how long the PIN is.
    expect(await sealPin('A LONGER PIN 0099', 'pass_a', key)).toHaveLength(sealed.length);
    // Never the same twice.
    expect(await sealPin('4821', 'pass_a', key)).not.toBe(sealed);
    expect(await openPin(sealed, 'pass_a', key)).toBe('4821');
  });

  it("doesn't open on another card, with another key or when it was changed", async () => {
    const key = await keyFrom(CODE);
    const sealed = await sealPin('4821', 'pass_a', key);
    await expect(openPin(sealed, 'pass_b', key)).rejects.toThrow();
    const other = await keyFrom(new Uint8Array(16));
    await expect(openPin(sealed, 'pass_a', other)).rejects.toThrow();
    await expect(openPin(sealed, 'pass_a', { ...other, id: key.id })).rejects.toThrow();
    const [version, id, data] = sealed.split('.');
    const changed = Buffer.from(data!, 'base64');
    changed[20]! ^= 1;
    await expect(
      openPin([version, id, changed.toString('base64')].join('.'), 'pass_a', key),
    ).rejects.toThrow();
  });
});
