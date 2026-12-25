import { readFileSync } from 'node:fs';
import { classifyAccountType, parseCsvTable, type FinanceDataset } from '@manaclaude/shared';
import type { Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { expect, open, test } from './fixtures';

/** The data taken out through Settings, read back from the files the browser saved. */

async function download(page: Page, testId: string): Promise<{ name: string; bytes: Buffer }> {
  const saved = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  const file = await saved;
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}

/** The rows of a spreadsheet by the names of its columns. */
function rowsOf(csv: string): Record<string, string>[] {
  const [header = [], ...rows] = parseCsvTable(csv.replace('\uFEFF', ''), ',');
  return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ''])));
}

/** "-12.34" to -1234. Every currency in the sample has two decimals. */
const minor = (text: string) => Number(text.replace('.', ''));

const sum = (amounts: number[]) => amounts.reduce((total, a) => total + a, 0);

test('everything in one file, and the transactions as a spreadsheet', async ({
  page,
  api,
  backend,
}) => {
  const data = await api.dataset();
  const listed = data.transactions.filter((t) => !t.isSplitParent);
  await open(page, '/settings/export', 'screen-settings-export');

  const all = await download(page, 'export-everything-send');
  expect(all.name).toMatch(/^passbook-\d{4}-\d{2}-\d{2}\.zip$/);
  const files = Object.fromEntries(
    Object.entries(unzipSync(new Uint8Array(all.bytes))).map(([name, b]) => [name, strFromU8(b)]),
  );
  for (const name of Object.keys(files))
    if (name !== 'README.txt') expect(files['README.txt'], name).toContain(name);

  const whole = JSON.parse(files['everything.json']!) as FinanceDataset & { sample: boolean };
  expect(whole.sample).toBe(false);
  expect(whole.transactions).toHaveLength(data.transactions.length);
  expect(whole.accounts).toEqual(data.accounts);

  // Added up, the amounts and the balances are the app's own.
  const inDollars = rowsOf(files['transactions.csv']!).filter((r) => r.Currency === 'USD');
  expect(sum(inDollars.map((r) => minor(r.Amount!)))).toBe(
    sum(listed.filter((t) => t.currency === 'USD').map((t) => t.amount)),
  );
  const balances = rowsOf(files['accounts.csv']!).filter((r) => r.Currency === 'USD');
  expect(sum(balances.map((r) => minor(r.Balance!)))).toBe(
    sum(
      data.accounts
        .filter((a) => a.currency === 'USD')
        .map((a) => (classifyAccountType(a.type) === 'liability' ? -a.balance : a.balance)),
    ),
  );
  // What opens the backend stays out of it.
  for (const [name, text] of Object.entries(files))
    expect(text.includes(backend.token), name).toBe(false);

  const sheet = await download(page, 'export-transactions-send');
  expect(sheet.name).toMatch(/^transactions-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(rowsOf(sheet.bytes.toString('utf8'))).toHaveLength(listed.length);
});
