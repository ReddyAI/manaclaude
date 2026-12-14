/**
 * Code 128, set B: printable ASCII (space to ~), which covers the numbers and
 * letters on gift cards and member cards. Each symbol is six widths (bar,
 * space, bar, space, bar, space) adding up to 11 modules; the stop symbol has
 * a seventh, a closing bar, for 13. The check symbol is the start value plus
 * each symbol's value times its position, modulo 103.
 */

/** Widths of the 107 symbols, by value. 103 to 105 start sets A to C; 106 is the stop. */
// prettier-ignore
export const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212',
  '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221',
  '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131',
  '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111',
  '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242',
  '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311',
  '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_B = 104;
const STOP = 106;
/** Blank modules a scanner needs on each side. */
export const QUIET_ZONE = 10;

/** True when every character fits in set B. */
export function canEncodeCode128(text: string): boolean {
  return text.length > 0 && /^[\x20-\x7E]+$/.test(text);
}

/** The symbol values: start B, one per character, the check symbol, the stop. */
export function code128Values(text: string): number[] {
  if (!canEncodeCode128(text)) throw new Error('Code 128 set B holds printable ASCII only.');
  const data = [...text].map((ch) => ch.charCodeAt(0) - 32);
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103;
  return [START_B, ...data, check, STOP];
}

/**
 * The barcode as modules, left to right (true for a bar), with the quiet
 * zone on both sides.
 */
export function code128Modules(text: string): boolean[] {
  const out: boolean[] = Array<boolean>(QUIET_ZONE).fill(false);
  for (const value of code128Values(text)) {
    const widths = CODE128_PATTERNS[value]!;
    for (let i = 0; i < widths.length; i += 1) {
      const bar = i % 2 === 0;
      for (let w = 0; w < Number(widths[i]); w += 1) out.push(bar);
    }
  }
  for (let i = 0; i < QUIET_ZONE; i += 1) out.push(false);
  return out;
}
