import type { PassCodeKind } from '@manaclaude/shared';
import { canEncodeCode128 } from './code128';
import { closestFormat, codeProblem, kindName, tidyCode, type CodeShape } from './codeKinds';
import { LIMITS } from './passEdit';
import { encodeQr } from './qr';

/**
 * Turning what the camera read into a pass's code. The card is then shown with
 * the very kind of barcode that was scanned. A code its own kind can't hold as
 * read is shown as a Code 128 barcode or a QR code, and one that fits neither
 * is kept as text only; the sheet says so.
 */

/** The kinds of code the camera is asked to look for. */
export const SCAN_TYPES = [
  'qr',
  'code128',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code39',
  'code93',
  'codabar',
  'itf14',
  'pdf417',
  'aztec',
  'datamatrix',
] as const;

export type ScanType = (typeof SCAN_TYPES)[number];

/** What the app calls the camera's kinds. */
const KIND: Record<ScanType, 'qr' | 'code128' | PassCodeKind> = {
  qr: 'qr',
  code128: 'code128',
  ean13: 'ean13',
  ean8: 'ean8',
  upc_a: 'upca',
  upc_e: 'upce',
  code39: 'code39',
  code93: 'code93',
  codabar: 'codabar',
  itf14: 'itf',
  pdf417: 'pdf417',
  aztec: 'aztec',
  datamatrix: 'datamatrix',
};

/**
 * The camera names a code's kind in a few spellings ("qr", "code128",
 * "org.iso.QRCode", "EAN_13"); this finds the one it means.
 */
export function scanTypeOf(raw: string): ScanType | null {
  const key = raw
    .toLowerCase()
    .replace(/^org\.(iso|gs1|ansi)\./, '')
    .replace(/[^a-z0-9]/g, '');
  const aliases: Record<string, ScanType> = {
    qr: 'qr',
    qrcode: 'qr',
    code128: 'code128',
    ean13: 'ean13',
    ean8: 'ean8',
    upca: 'upc_a',
    upce: 'upc_e',
    code39: 'code39',
    code39mod43: 'code39',
    code93: 'code93',
    codabar: 'codabar',
    itf: 'itf14',
    itf14: 'itf14',
    interleaved2of5: 'itf14',
    pdf417: 'pdf417',
    aztec: 'aztec',
    datamatrix: 'datamatrix',
  };
  return aliases[key] ?? null;
}

export interface ScannedCode {
  code: string;
  shape: CodeShape;
  /** What the sheet says about the scan. */
  note: string;
}

// Line breaks and other signs nobody can see or type. The backend takes none.
const CONTROL = /[\x00-\x1F\x7F]+/g;

const fits = (shape: 'code128' | 'qr', code: string) =>
  shape === 'qr' ? encodeQr(code) !== null : canEncodeCode128(code);

/** The code and how to show it for one scan, or null if it read nothing. */
export function fromScan(rawType: string, data: string): ScannedCode | null {
  const read = data.trim();
  const plain = read.replace(CONTROL, ' ').trim();
  if (plain === '') return null;
  const type = scanTypeOf(rawType);
  const kind = type && KIND[type];
  const name =
    kind === null
      ? 'code'
      : kind === 'qr'
        ? 'QR code'
        : kind === 'code128'
          ? 'Code 128 barcode'
          : kindName(kind);
  const scanned = `Scanned ${/^[AEI]/.test(name) ? 'an' : 'a'} ${name}.`;
  if (plain.length > LIMITS.code)
    return {
      code: plain.slice(0, LIMITS.code),
      shape: 'none',
      note: `${scanned} It is too long to keep whole, so only the first ${LIMITS.code} characters are kept, as text only. Check it before saving.`,
    };
  if (plain !== read)
    return {
      code: plain,
      shape: 'none',
      note: `${scanned} It holds signs the app can't keep, so only its plain text is here. Check it before saving.`,
    };

  if (kind === 'code128' || kind === 'qr') {
    if (fits(kind, plain)) return { code: plain, shape: kind, note: scanned };
  } else if (kind !== null) {
    if (codeProblem(kind, plain) === null)
      return { code: tidyCode(kind, plain), shape: kind, note: scanned };
    const closest = closestFormat(kind);
    if (fits(closest, plain))
      return {
        code: plain,
        shape: closest,
        note: `${scanned} The app can't draw it as it was read, so it will show as a ${closest === 'qr' ? 'QR code' : 'standard barcode'} with the same contents. If the scanner at the till doesn't read it, show the number.`,
      };
  }
  return {
    code: plain,
    shape: 'none',
    note: `${scanned} The app can't draw this one, so it's kept as text only.`,
  };
}
