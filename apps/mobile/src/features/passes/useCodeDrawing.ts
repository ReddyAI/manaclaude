import type { Pass, PassCodeKind } from '@manaclaude/shared';
import { useEffect, useState } from 'react';
import { canEncodeCode128, code128Modules } from './code128';
import { kindName } from './codeKinds';
import { drawCode, type DrawnCode } from './drawCode';
import { encodeQr } from './qr';

export interface CodeDrawing {
  drawn: DrawnCode;
  /** "Barcode", "QR code", "Aztec code": what a screen reader calls it. */
  name: string;
  testID: string;
  /** The card's own kind, when it couldn't be drawn and this is the closest one. */
  insteadOf: PassCodeKind | null;
}

/** The two kinds the app draws at once, without the library. */
function drawnHere(code: string, format: Pass['codeFormat']): CodeDrawing | null {
  if (format === 'code128' && canEncodeCode128(code)) {
    const drawn: DrawnCode = { kind: 'bars', modules: code128Modules(code) };
    return { drawn, name: 'Barcode', testID: 'pass-barcode', insteadOf: null };
  }
  const qr = format === 'qr' ? encodeQr(code) : null;
  if (!qr) return null;
  const drawn: DrawnCode = { kind: 'matrix', modules: qr.modules };
  return { drawn, name: 'QR code', testID: 'pass-qr', insteadOf: null };
}

/**
 * A pass's code as a picture for a scanner: null when it's text only, and
 * undefined for the moment it takes to draw one of the rarer kinds.
 */
export function useCodeDrawing({
  code,
  codeFormat,
  codeKind = null,
}: Pick<Pass, 'code' | 'codeFormat' | 'codeKind'>): CodeDrawing | null | undefined {
  const wanted = code !== null && codeKind !== null ? `${codeKind}|${code}` : null;
  const [made, setMade] = useState<{ wanted: string; drawn: DrawnCode | null } | null>(null);
  useEffect(() => {
    if (wanted === null || code === null || codeKind === null) return;
    let here = true;
    const done = (drawn: DrawnCode | null) => {
      if (here) setMade({ wanted, drawn });
    };
    drawCode(codeKind, code).then(done, () => done(null));
    return () => {
      here = false;
    };
  }, [wanted, code, codeKind]);

  if (code === null) return null;
  if (codeKind === null) return drawnHere(code, codeFormat);
  if (made?.wanted !== wanted) return undefined;
  if (made.drawn)
    return {
      drawn: made.drawn,
      name: kindName(codeKind),
      testID: `pass-${codeKind}`,
      insteadOf: null,
    };
  const closest = drawnHere(code, codeFormat);
  return closest && { ...closest, insteadOf: codeKind };
}
