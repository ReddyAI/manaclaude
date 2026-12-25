import { readFileSync } from 'node:fs';
import type { Pass, PassCodeFormat, PassCodeKind } from '@manaclaude/shared';
import type { Page } from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { expect, open, test } from './fixtures';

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
