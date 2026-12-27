import wasm from 'zxing-wasm/reader/zxing_reader.wasm';

let ready: Promise<void> | null = null;

/**
 * A browser without a barcode reader of its own gets ZXing's from expo-camera.
 * Left to itself that one loads its program from another site, so it is told
 * here to take the copy that comes with the app. Call it before anything reads
 * a code. It loads nothing yet.
 */
export function readyReader(): Promise<void> {
  ready ??= import('barcode-detector').then(
    ({ prepareZXingModule }) => {
      prepareZXingModule({ overrides: { locateFile: () => wasm }, fireImmediately: false });
    },
    (e: unknown) => {
      ready = null; // The next try asks for it again.
      throw e;
    },
  );
  return ready;
}

/** Lets the browser forget the picture. */
export const letGo = (uri: string): void => URL.revokeObjectURL(uri);
