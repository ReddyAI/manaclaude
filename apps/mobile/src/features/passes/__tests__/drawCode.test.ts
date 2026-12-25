import { readFileSync } from 'node:fs';
import { PASS_CODE_KINDS, type PassCodeKind } from '@manaclaude/shared';
import { prepareZXingModule, readBarcodes, type ReadInputBarcodeFormat } from 'zxing-wasm/reader';
import { checkDigit, codeProblem, tidyCode } from '../codeKinds';
import { drawCode, type DrawnCode } from '../drawCode';

/**
 * Every kind of barcode is drawn and then read back with a barcode reader
 * (ZXing), the way a scanner at a till would. All codes are invented.
 */

const PIXELS = 4;
const QUIET = 4;
const TALL = 40;

/** The drawing as a picture: black on white, a few pixels to a module. */
function picture(drawn: DrawnCode): ImageData {
  const rows =
    drawn.kind === 'bars' ? Array.from({ length: TALL }, () => drawn.modules) : drawn.modules;
  const width = (rows[0]!.length + QUIET * 2) * PIXELS;
  const height = (rows.length + QUIET * 2) * PIXELS;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  rows.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < PIXELS; dy += 1)
        for (let dx = 0; dx < PIXELS; dx += 1) {
          const at = ((y + QUIET) * PIXELS + dy) * width + (x + QUIET) * PIXELS + dx;
          data.fill(0, at * 4, at * 4 + 3);
        }
    }),
  );
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

const FORMAT: Record<PassCodeKind, ReadInputBarcodeFormat> = {
  ean13: 'EAN-13',
  ean8: 'EAN-8',
  upca: 'UPC-A',
  upce: 'UPC-E',
  code39: 'Code39',
  code93: 'Code93',
  codabar: 'Codabar',
  itf: 'ITF',
  pdf417: 'PDF417',
  aztec: 'Aztec',
  datamatrix: 'DataMatrix',
};

async function readBack(kind: PassCodeKind, code: string): Promise<string | undefined> {
  const read = await readBarcodes(picture(await drawCode(kind, code)), {
    formats: [FORMAT[kind]],
    tryHarder: true,
  });
  return read[0]?.text;
}

beforeAll(() => {
  prepareZXingModule({
    overrides: {
      wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm')).buffer,
    },
  });
});

describe('drawing a card in its own kind of barcode', () => {
  const samples: Record<PassCodeKind, [typed: string, read: string][]> = {
    // The last digit is worked out when it's missing, and spaces in a printed number don't count.
    ean13: [
      ['5901234123457', '5901234123457'],
      ['5 901234 12345', '5901234123457'],
    ],
    ean8: [['96385074', '96385074']],
    // This reader writes both American kinds out as the 13 digits they stand for.
    upca: [
      ['036000291452', '0036000291452'],
      ['03600029145', '0036000291452'],
    ],
    upce: [
      ['01234565', '0012345000065'],
      ['123456', '0012345000065'],
    ],
    code39: [
      ['MEMBER-0042', 'MEMBER-0042'],
      ['member 42', 'member 42'],
    ],
    code93: [
      ['GYM 7731', 'GYM 7731'],
      ['gym_7731', 'gym_7731'],
    ],
    codabar: [
      ['A21234567890B', '21234567890'],
      ['21234567890', '21234567890'],
    ],
    itf: [['00012345678905', '00012345678905']],
    pdf417: [
      [
        'M1DOE/JANE EABC123 JFKLHRXX 0178 310Y022A0050',
        'M1DOE/JANE EABC123 JFKLHRXX 0178 310Y022A0050',
      ],
      ['Café, row 4', 'Café, row 4'],
    ],
    aztec: [
      ['TICKET 42, seat 12F', 'TICKET 42, seat 12F'],
      ['Straße 7', 'Straße 7'],
    ],
    datamatrix: [['https://club.example.test/m/7731', 'https://club.example.test/m/7731']],
  };

  it.each(PASS_CODE_KINDS.flatMap((kind) => samples[kind].map(([a, b]) => [kind, a, b] as const)))(
    '%s: "%s" reads as "%s"',
    async (kind, typed, expected) => {
      expect(codeProblem(kind, typed)).toBeNull();
      const read = await readBack(kind, typed);
      // A reader may hand over a Codabar with its opening and closing letters.
      expect(kind === 'codabar' ? read?.replace(/[A-D]/g, '') : read).toBe(expected);
    },
  );

  it('leaves blank space on both sides of a line of bars', async () => {
    const drawn = await drawCode('ean13', '5901234123457');
    if (drawn.kind !== 'bars') throw new Error('Not bars.');
    const first = drawn.modules.indexOf(true);
    const last = drawn.modules.lastIndexOf(true);
    expect(first).toBeGreaterThanOrEqual(11);
    expect(drawn.modules.length - 1 - last).toBeGreaterThanOrEqual(11);
    // An EAN-13 is 95 modules wide.
    expect(last - first + 1).toBe(95);
  });
});

describe('what each kind can hold', () => {
  it('works out the last digit of a shop barcode', () => {
    expect(checkDigit('590123412345')).toBe(7);
    expect(checkDigit('03600029145')).toBe(2);
    expect(checkDigit('9638507')).toBe(4);
  });

  it.each([
    ['ean13', '590123412345X', 'An EAN-13 barcode holds 13 digits.'],
    ['ean13', '12345', 'An EAN-13 barcode holds 13 digits.'],
    ['ean13', '5901234123450', "The last digit doesn't fit the others. Check the number."],
    ['ean8', '96385070', "The last digit doesn't fit the others. Check the number."],
    ['upca', '1234', 'A UPC-A barcode holds 12 digits.'],
    ['upce', '01234560', "The last digit doesn't fit the others. Check the number."],
    ['upce', '91234565', 'A UPC-E barcode holds 6 to 8 digits.'],
    ['itf', '12345', 'An ITF barcode holds an even number of digits.'],
    ['codabar', 'LIBRARY 12', 'A Codabar barcode holds digits and the signs - $ : / . + only.'],
    ['code39', 'Café 12', 'A Code 39 barcode holds plain letters, digits and symbols only.'],
    ['aztec', 'é'.repeat(501), 'Too long for an Aztec code.'],
  ] as const)('%s refuses "%s"', (kind, code, problem) => {
    expect(codeProblem(kind, code)).toBe(problem);
  });

  it('takes the spaces out of a number only', () => {
    expect(tidyCode('ean13', ' 5 901234 123457 ')).toBe('5901234123457');
    expect(tidyCode('code39', ' MEMBER 0042 ')).toBe('MEMBER 0042');
    expect(tidyCode(null, ' 12 34 ')).toBe('12 34');
  });
});
