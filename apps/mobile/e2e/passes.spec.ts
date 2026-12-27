import { readFileSync } from 'node:fs';
import type { Pass, PassCodeFormat, PassCodeKind } from '@manaclaude/shared';
import type { Page } from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { code128Modules } from '../src/features/passes/code128';
import { encodeQr } from '../src/features/passes/qr';
import { expect, open, picture, test } from './fixtures';

/**
 * Gift cards and passes: a barcode reader (ZXing) reads each code off a
 * picture of the screen, the way a scanner at a till would. All codes are
 * invented. Serial: the tests of one width share its Worker.
 */
test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
});

/** What a scanner reads off a code on the screen. */
async function scan(page: Page, testId: string): Promise<{ text: string; format: string }[]> {
  const picture = await page.getByTestId(testId).screenshot();
  const found = await readBarcodes(new Uint8Array(picture), { tryHarder: true });
  return found.map(({ text, format }) => ({ text, format }));
}

const card: Omit<Pass, 'id' | 'createdAt' | 'updatedAt'> = {
  kind: 'loyalty',
  name: 'Invented club',
  merchant: null,
  currency: null,
  startingBalance: null,
  entries: [],
  code: null,
  codeFormat: 'none',
  expiresOn: null,
  notes: null,
  archived: false,
};

const CODES: [testId: string, format: PassCodeFormat, kind: PassCodeKind | null, code: string][] = [
  ['pass-barcode', 'code128', null, 'GC-6006491234567890'],
  ['pass-qr', 'qr', null, 'https://club.example.test/m/7731'],
  ['pass-ean13', 'code128', 'ean13', '5901234123457'],
  ['pass-ean8', 'code128', 'ean8', '96385074'],
  ['pass-code39', 'code128', 'code39', 'MEMBER-0042'],
  ['pass-code93', 'code128', 'code93', 'GYM 7731'],
  ['pass-itf', 'code128', 'itf', '00012345678905'],
  ['pass-pdf417', 'qr', 'pdf417', 'M1DOE/JANE EABC123 JFKLHRXX 0178 310Y022A0050'],
  ['pass-aztec', 'qr', 'aztec', 'TICKET 42, seat 12F'],
  ['pass-datamatrix', 'qr', 'datamatrix', 'https://club.example.test/m/7731'],
];

test('every kind of barcode can be read off the screen', async ({ page, api }) => {
  for (const [testId, codeFormat, codeKind, code] of CODES) {
    const id = `pass_e2e_${testId.replace('pass-', '')}`;
    await api.send('PUT', `/v1/passes/${id}`, { ...card, code, codeFormat, codeKind });
    await open(page, `/passes/${id}`, 'screen-pass');
    await expect(page.getByTestId(testId)).toBeVisible();
    expect((await scan(page, testId)).map((c) => c.text)).toEqual([code]);
    await api.send('DELETE', `/v1/passes/${id}`);
  }
});

test('a gift card added by hand keeps its kind of barcode, and can count in net worth', async ({
  page,
  api,
}) => {
  await open(page, '/passes', 'screen-passes');
  await page.getByTestId('passes-add').click();
  const sheet = page.getByTestId('pass-sheet');
  await sheet.getByTestId('pass-name').fill('E2E market card');
  await sheet.getByTestId('pass-shapes-all').click();
  await sheet.getByTestId('pass-shape-ean13').click();
  await sheet.getByTestId('pass-code').fill('5901234123458');
  await sheet.getByTestId('pass-balance').fill('80');
  await sheet.getByTestId('pass-save').click();
  await expect(sheet.getByText("The last digit doesn't fit the others.")).toBeVisible();
  await sheet.getByTestId('pass-code').fill('5 901234 123457');
  await sheet.getByTestId('pass-save').click();
  await expect(sheet).toHaveCount(0);

  const row = page.getByText('E2E market card');
  await expect(row).toBeVisible();
  const { passes } = await api.get<{ passes: Pass[] }>('/v1/passes');
  const made = passes.find((p) => p.name === 'E2E market card');
  expect(made).toMatchObject({ code: '5901234123457', codeKind: 'ean13', startingBalance: 8_000 });

  await page.getByTestId('passes-in-net-worth').click();
  await expect
    .poll(async () => (await api.dataset()).settings?.giftCardsInNetWorth ?? null)
    .toBe(true);
  await open(page, '/networth', 'screen-networth');
  await expect(page.getByText('Gift cards', { exact: true })).toBeVisible();

  await open(page, `/passes/${made!.id}`, 'screen-pass');
  await expect(page.getByTestId('pass-left')).toHaveText('$80.00');
  expect((await scan(page, 'pass-ean13')).map((c) => c.text)).toEqual(['5901234123457']);

  await api.send('DELETE', `/v1/passes/${made!.id}`);
  await api.send('PATCH', '/v1/settings', { giftCardsInNetWorth: false });
});

/** A picture with these rows of modules drawn in black, as an SVG's data. */
function drawing(rows: boolean[][], unit: number, height: number, x: number, y: number): string {
  return rows
    .flatMap((row, r) =>
      row.map((on, c) =>
        on
          ? `<rect x="${x + c * unit}" y="${y + r * height}" width="${unit}" height="${height}"/>`
          : '',
      ),
    )
    .join('');
}

test("a gift card's PIN isn't shown or typed in a browser, and saving there keeps it", async ({
  page,
  api,
}) => {
  // Shaped like a sealed PIN. There is none in it.
  const sealedPin = `1.0a1b2c3d.${'Qk9P'.repeat(20)}`;
  const id = 'pass_e2e_pin';
  await api.send('PUT', `/v1/passes/${id}`, {
    ...card,
    kind: 'gift_card',
    name: 'Invented tea shop',
    currency: 'USD',
    startingBalance: 4_000,
    code: '6006499900112233',
    codeFormat: 'code128',
    sealedPin,
  });
  await open(page, `/passes/${id}`, 'screen-pass');
  await expect(page.getByTestId('pass-pin-text')).toHaveText('••••');
  await expect(page.getByTestId('pass-pin-note')).toContainText('Open this on your phone');
  await expect(page.getByTestId('pass-pin-show')).toHaveCount(0);
  await page.getByTestId('pass-pin-note').scrollIntoViewIfNeeded();
  await picture(page, 'pass-pin-in-browser');
  await page.getByTestId('pass-edit').click();
  const sheet = page.getByTestId('pass-sheet');
  await sheet.getByTestId('pass-pin-blocked').scrollIntoViewIfNeeded();
  await picture(page, 'pass-pin-form-in-browser', sheet);
  await sheet.getByTestId('pass-name').fill('Invented tea house');
  await sheet.getByTestId('pass-save').click();
  await expect(sheet).toHaveCount(0);
  const { passes } = await api.get<{ passes: Pass[] }>('/v1/passes');
  expect(passes.find((p) => p.id === id)).toMatchObject({ name: 'Invented tea house', sealedPin });
});

/** What a screenshot of a card looks like, as a PNG drawn by the browser itself. */
async function screenshotOf(page: Page, drawings: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="900"><rect width="800" height="900" fill="#fff"/>${drawings}</svg>`;
  const data = await page.evaluate(async (source) => {
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1]!;
  }, svg);
  return Buffer.from(data, 'base64');
}

test('a code is read off a screenshot, with nothing loaded from another site', async ({ page }) => {
  const strangers: string[] = [];
  page.on('request', (r) => {
    const { protocol, hostname } = new URL(r.url());
    if (protocol.startsWith('http') && hostname !== '127.0.0.1') strangers.push(r.url());
  });
  await open(page, '/passes', 'screen-passes');
  const bars = drawing([code128Modules('GC-5500112233')], 3, 160, 60, 60);
  const square = drawing(encodeQr('https://club.example.test/m/9')!.modules, 10, 10, 200, 400);
  const use = async (drawings: string) => {
    const buffer = await screenshotOf(page, drawings);
    const chosen = page.waitForEvent('filechooser');
    await page.getByTestId('pass-picture').click();
    await (await chosen).setFiles({ name: 'card.png', mimeType: 'image/png', buffer });
  };
  await page.getByTestId('passes-add').click();
  const sheet = page.getByTestId('pass-sheet');
  const code = sheet.getByTestId('pass-code');

  await use(square);
  await expect(code).toHaveValue('https://club.example.test/m/9');
  await expect(sheet.getByTestId('pass-scan-note')).toHaveText('Scanned a QR code.');
  await use(bars);
  await expect(code).toHaveValue('GC-5500112233');
  await expect(sheet.getByTestId('pass-scan-note')).toHaveText('Scanned a Code 128 barcode.');

  await use(bars + square);
  await expect(sheet.getByTestId('pass-found')).toBeVisible();
  await sheet.getByTestId('pass-found').scrollIntoViewIfNeeded();
  await picture(page, 'pass-several-codes', sheet);
  await sheet.getByText('https://club.example.test/m/9').click();
  await expect(code).toHaveValue('https://club.example.test/m/9');

  await use('');
  await expect(sheet.getByTestId('pass-picture-problem')).toBeVisible();
  await picture(page, 'pass-no-code', sheet);
  expect(strangers).toEqual([]);
});
