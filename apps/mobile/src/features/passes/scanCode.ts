import type { PassCodeFormat } from '@manaclaude/shared';
import { canEncodeCode128 } from './code128';
import { LIMITS } from './passEdit';
import { encodeQr } from './qr';

/**
 * Turning what the camera read into a pass's code. The app draws two kinds
 * of code: a Code 128 barcode and a QR code. A scanned code of another kind
 * is drawn as the closest of the two, and the sheet says so:
 *
 * - Other one-line barcodes (EAN, UPC, Code 39, Code 93, Codabar, ITF) hold
 *   digits or plain letters, so they are drawn as Code 128 with the same
 *   number. Most shop scanners read Code 128.
 * - Other square codes (PDF417, Aztec, Data Matrix) are drawn as a QR code
 *   with the same contents.
 * - Anything that cannot be drawn either way is kept as text only.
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

const NAMES: Record<ScanType, string> = {
  qr: 'QR code',
  code128: 'Code 128 barcode',
  ean13: 'EAN-13 barcode',
  ean8: 'EAN-8 barcode',
  upc_a: 'UPC-A barcode',
  upc_e: 'UPC-E barcode',
  code39: 'Code 39 barcode',
  code93: 'Code 93 barcode',
  codabar: 'Codabar barcode',
  itf14: 'ITF barcode',
  pdf417: 'PDF417 code',
  aztec: 'Aztec code',
  datamatrix: 'Data Matrix code',
};

const LINEAR: ReadonlySet<ScanType> = new Set([
  'code128',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code39',
  'code93',
  'codabar',
  'itf14',
]);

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
  codeFormat: PassCodeFormat;
  /** What the sheet says about the scan. */
  note: string;
}

/** The code and format to put in the form for one scan, or null if it read nothing. */
export function fromScan(rawType: string, data: string): ScannedCode | null {
  const code = data.trim();
  if (code === '') return null;
  const type = scanTypeOf(rawType);
  const name = type ? NAMES[type] : 'code';
  const article = /^[AEIOU]/.test(name) ? 'an' : 'a';
  const scanned = `Scanned ${article} ${name}.`;
  if (code.length > LIMITS.code)
    return {
      code: code.slice(0, LIMITS.code),
      codeFormat: 'none',
      note: `${scanned} It is too long to keep whole, so only the first ${LIMITS.code} characters are kept, as text only. Check it before saving.`,
    };

  if (type === 'code128' || type === 'qr') {
    const fits = type === 'qr' ? encodeQr(code) !== null : canEncodeCode128(code);
    if (fits) return { code, codeFormat: type, note: scanned };
  } else if (type !== null && LINEAR.has(type) && canEncodeCode128(code)) {
    return {
      code,
      codeFormat: 'code128',
      note: `${scanned} It will show as a standard barcode with the same number, which most shop scanners read.`,
    };
  } else if (type !== null && !LINEAR.has(type) && encodeQr(code) !== null) {
    return {
      code,
      codeFormat: 'qr',
      note: `${scanned} It will show as a QR code with the same contents. If the scanner at the till does not read it, show the number.`,
    };
  }
  return {
    code,
    codeFormat: 'none',
    note: `${scanned} The app cannot draw this one, so it is kept as text only.`,
  };
}
