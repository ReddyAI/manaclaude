import type { PassCodeKind } from '@manaclaude/shared';
import { loadBarcodeLibrary } from './barcodeLibrary';
import { tidyCode } from './codeKinds';

/** Draws the kinds of barcode that code128.ts and qr.ts don't. */

export type DrawnCode =
  { kind: 'bars'; modules: boolean[] } | { kind: 'matrix'; modules: boolean[][] };

/** Blank modules on both sides of a line of bars: the most any of these kinds asks for. */
const QUIET = 11;

const CODE39 = /^[0-9A-Z\-. $/+%]+$/;

/** The library's name for the kind, the text the way it wants it, and its options. */
export function drawingOf(
  kind: PassCodeKind,
  typed: string,
): [name: string, text: string, options?: string] {
  const code = tidyCode(kind, typed);
  switch (kind) {
    // Six digits are a UPC-E number without its number system, which is then 0.
    case 'upce':
      return ['upce', code.length === 6 ? `0${code}` : code];
    // Lower case and most signs need the long form of these two.
    case 'code39':
      return [CODE39.test(code) ? 'code39' : 'code39ext', code];
    case 'code93':
      // Its two check signs are part of the kind, but the library adds them only when asked.
      return [CODE39.test(code) ? 'code93' : 'code93ext', code, 'includecheck'];
    // A number without the letters that open and close a Codabar gets the common pair.
    case 'codabar':
      return ['rationalizedCodabar', /^[A-D]/i.test(code) ? code.toUpperCase() : `A${code}A`];
    case 'itf':
      return ['interleaved2of5', code];
    case 'aztec':
      return ['azteccode', code];
    default:
      return [kind, code];
  }
}

function toBars(widths: readonly number[]): boolean[] {
  const modules = Array<boolean>(QUIET).fill(false);
  widths.forEach((width, i) => {
    for (let n = 0; n < width; n += 1) modules.push(i % 2 === 0);
  });
  return modules.concat(Array<boolean>(QUIET).fill(false));
}

/** Throws when the code doesn't fit the kind, or the library can't be loaded. */
export async function drawCode(kind: PassCodeKind, code: string): Promise<DrawnCode> {
  const draw = await loadBarcodeLibrary();
  const [name, text, options = ''] = drawingOf(kind, code);
  const drawn = draw(name, text, options)[0];
  if (!drawn) throw new Error(`Nothing drawn for ${name}.`);
  if ('sbs' in drawn) return { kind: 'bars', modules: toBars(drawn.sbs) };
  const { pixs, pixx, pixy } = drawn;
  const rows = Array.from({ length: pixy }, (_, y) =>
    Array.from({ length: pixx }, (__, x) => pixs[y * pixx + x] === 1),
  );
  return { kind: 'matrix', modules: rows };
}
