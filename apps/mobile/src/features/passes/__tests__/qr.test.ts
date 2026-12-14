import {
  alignmentPositions,
  dataBytes,
  dataCodewords,
  encodeQr,
  formatBits,
  reedSolomonDivisor,
  reedSolomonRemainder,
  versionBits,
  versionFor,
  withErrorCorrection,
} from '../qr';

/**
 * The QR encoder behind a pass's QR code. The two whole symbols below came
 * from an independent encoder, with the same mask, and match module for
 * module; each row is the modules read left to right as a binary number.
 */

const rows = (modules: boolean[][]) =>
  modules.map((r) => BigInt(`0b${r.map(Number).join('')}`).toString(16));

// prettier-ignore
const HELLO_MASK_0 = [
  '1fcc7f', '105741', '17455d', '17455d', '175f5d', '104a41', '1fd57f', '0', '154912',
  '1ba73', '6dabf', '93f12', '57ab0', '1a97', '1fc537', '104c22', '175512', '174b76',
  '175555', '104212', '1fdf23',
];

// prettier-ignore
const A120_MASK_1 = [
  '1fd4c9e5597f', '1047c2a44a41', '1752575eea5d', '174fe94aab5d', '174429f5575d',
  '105efd144041', '1fd55555557f', 'c67111000', '146453f55625', '1937901aaaa1', '64e0f5bb9b5',
  '73468a1101a', '1adc55b5565b', '193da41aaaa1', '343ae5bb9b5', '738baa1101a', '15f815b5565b',
  '3b9c41aaaa1', '1453ee5bb9b5', '1ab80aa1101a', 'bfb25f557fb', '151a551aab11', '195f9f5bb955',
  '1d12c911111a', 'bfe2ff555fb', '1c365b4aa8a1', '18d396ebbb55', '1c80cca11348', '95f235556ea',
  '1e316b4aa8a1', '16e10eebbb55', '16b6a4a1134a', '11d3535556eb', '1b359f4aa8a1', '1612eebbb55',
  'f36a4a1134a', '136173f557fb', '17bd1aab11', '1fd1bd5bbb55', '104f2b11111a', '1744bff557fb',
  '1748beaaa913', '1750bfbbb955', '1040211112a8', '1fd19d5557b9',
];

describe('the QR encoder', () => {
  it('draws a version 1 symbol exactly as the reference does', () => {
    const qr = encodeQr('hello world!', 0)!;
    expect(qr.version).toBe(1);
    expect(qr.modules).toHaveLength(21);
    expect(rows(qr.modules)).toEqual(HELLO_MASK_0);
  });

  it('draws a version 7 symbol, with its version blocks, exactly as the reference does', () => {
    const qr = encodeQr('a'.repeat(120), 1)!;
    expect(qr.version).toBe(7);
    expect(rows(qr.modules)).toEqual(A120_MASK_1);
  });

  it('computes error correction as in the standard example', () => {
    // ISO/IEC 18004 Annex I: "01234567" at version 1-M.
    const data = [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17];
    expect(reedSolomonRemainder(data, reedSolomonDivisor(10))).toEqual([
      165, 36, 212, 193, 237, 54, 199, 135, 44, 85,
    ]);
  });

  it('codes the format and version information as the standard tables say', () => {
    expect(formatBits(0).toString(2).padStart(15, '0')).toBe('101010000010010');
    expect(formatBits(5).toString(2).padStart(15, '0')).toBe('100000011001110');
    expect(formatBits(7).toString(2).padStart(15, '0')).toBe('100101010100000');
    expect(versionBits(7)).toBe(0x07c94);
    expect(versionBits(40)).toBe(0x28c69);
  });

  it('picks the smallest version that holds the bytes, up to version 40', () => {
    expect(dataCodewords(1)).toBe(16);
    expect(dataCodewords(40)).toBe(2334);
    expect(versionFor(14)).toBe(1);
    expect(versionFor(15)).toBe(2);
    expect(versionFor(26)).toBe(2);
    expect(versionFor(2331)).toBe(40);
    expect(versionFor(2332)).toBeNull();
    expect(encodeQr('x'.repeat(2332))).toBeNull();
  });

  it('pads the data and interleaves the blocks to the full length', () => {
    const bytes = [...new TextEncoder().encode('Invented')];
    const data = dataBytes(bytes, 1);
    expect(data).toHaveLength(16);
    expect(data.slice(-2)).toEqual([0xec, 0x11]);
    // Version 5-M has two blocks of 43 data codewords and 24 error correction each.
    expect(withErrorCorrection(dataBytes(bytes, 5), 5)).toHaveLength(134);
  });

  it('places the alignment patterns where the standard tables do', () => {
    expect(alignmentPositions(1)).toEqual([]);
    expect(alignmentPositions(2)).toEqual([6, 18]);
    expect(alignmentPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
  });

  it('picks a mask by itself and keeps the finder patterns', () => {
    const qr = encodeQr('https://example.test/pass/INV-0042')!;
    expect(qr.mask).toBeGreaterThanOrEqual(0);
    expect(qr.mask).toBeLessThan(8);
    const n = qr.modules.length;
    expect(n).toBe(qr.version * 4 + 17);
    // The top-left finder: a dark ring, a light ring, a dark 3x3 core.
    expect(qr.modules[0]!.slice(0, 7).every(Boolean)).toBe(true);
    expect(qr.modules[1]!.slice(0, 7).map(Number).join('')).toBe('1000001');
    expect(qr.modules[3]!.slice(0, 7).map(Number).join('')).toBe('1011101');
    expect(qr.modules[0]!.slice(n - 7).every(Boolean)).toBe(true);
    expect(qr.modules[n - 1]!.slice(0, 7).every(Boolean)).toBe(true);
    // The dark module beside the lower-left format bits.
    expect(qr.modules[n - 8]![8]).toBe(true);
  });

  it('encodes text beyond ASCII as UTF-8', () => {
    // 11 characters, but 15 bytes: one more than version 1 holds.
    expect(encodeQr('₹500 card ✓')!.version).toBe(2);
    expect(encodeQr('500 card')!.version).toBe(1);
  });
});
