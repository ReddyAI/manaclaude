import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ZXING_WASM_SHA256 } from 'barcode-detector';

/** The browser's reader and the program shipped for it (codeReader.web.ts) have to belong together. */
it('ships the very program its barcode reader was made with', () => {
  const program = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  expect(createHash('sha256').update(program).digest('hex')).toBe(ZXING_WASM_SHA256);
});
