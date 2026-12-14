import {
  canEncodeCode128,
  code128Modules,
  code128Values,
  CODE128_PATTERNS,
  QUIET_ZONE,
} from '../code128';

/** The Code 128 (set B) encoder behind a gift card's barcode. */

const widths = (p: string) => [...p].map(Number);

describe('the Code 128 table', () => {
  it('has 107 symbols, each 11 modules wide and the stop 13', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((p, value) => {
      const sum = widths(p).reduce((a, b) => a + b, 0);
      expect([value, sum]).toEqual([value, value === 106 ? 13 : 11]);
    });
  });

  it('gives every symbol an even number of bar modules and an odd number of space modules', () => {
    // The parity check a scanner relies on.
    CODE128_PATTERNS.slice(0, 106).forEach((p) => {
      const w = widths(p);
      expect((w[0]! + w[2]! + w[4]!) % 2).toBe(0);
      expect((w[1]! + w[3]! + w[5]!) % 2).toBe(1);
    });
  });

  it('never uses one pattern for two symbols', () => {
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
  });

  it('starts sets A, B and C and stops as the standard says', () => {
    expect(CODE128_PATTERNS[103]).toBe('211412');
    expect(CODE128_PATTERNS[104]).toBe('211214');
    expect(CODE128_PATTERNS[105]).toBe('211232');
    expect(CODE128_PATTERNS[106]).toBe('2331112');
  });
});

describe('encoding a code', () => {
  it('adds start B, the check symbol and the stop', () => {
    // "Wikipedia": (104 + 55*1 + 73*2 + 75*3 + 73*4 + 80*5 + 69*6 + 68*7 + 73*8 + 65*9) % 103 = 88.
    expect(code128Values('Wikipedia')).toEqual([104, 55, 73, 75, 73, 80, 69, 68, 73, 65, 88, 106]);
    // A one-character code: (104 + 17) % 103 = 18.
    expect(code128Values('1')).toEqual([104, 17, 18, 106]);
  });

  it('draws 11 modules a symbol, 13 for the stop, inside a quiet zone that starts and ends blank', () => {
    const text = '6006491234567890';
    const modules = code128Modules(text);
    expect(modules).toHaveLength(QUIET_ZONE * 2 + (text.length + 2) * 11 + 13);
    expect(modules.slice(0, QUIET_ZONE).some(Boolean)).toBe(false);
    expect(modules.slice(-QUIET_ZONE).some(Boolean)).toBe(false);
    // Start B: bar 2, space 1, bar 1, space 2, bar 1, space 4.
    expect(
      modules
        .slice(QUIET_ZONE, QUIET_ZONE + 11)
        .map(Number)
        .join(''),
    ).toBe('11010010000');
    // The stop ends on its two-module bar.
    expect(modules.slice(-QUIET_ZONE - 2, -QUIET_ZONE)).toEqual([true, true]);
  });

  it('holds printable ASCII only', () => {
    expect(canEncodeCode128('AB-12 x~')).toBe(true);
    expect(canEncodeCode128('')).toBe(false);
    expect(canEncodeCode128('Café')).toBe(false);
    expect(canEncodeCode128('a\tb')).toBe(false);
    expect(() => code128Values('é')).toThrow();
  });
});
