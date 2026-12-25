import { addDays, type Transaction } from '@manaclaude/shared';
import { expect, open, test, type WorkerApi } from './fixtures';

/**
 * A Venmo statement through the import page: a payment the bank has already
 * gets its name there, the rest goes into a Venmo account, and an undo takes
 * all of it back. The statement is invented and laid out like Venmo's own.
 */
const COLUMNS = [
  ...['', 'ID', 'Datetime', 'Type', 'Status', 'Note', 'From', 'To', 'Amount (total)'],
  ...['Amount (fee)', 'Funding Source', 'Destination', 'Beginning Balance', 'Ending Balance'],
];
type Cells = Record<string, string>;

const payment = (id: number, day: string, more: Cells): Cells => ({
  ID: String(4_100_000_000_000 + id),
  Datetime: `${day}T12:00:00`,
  Type: 'Payment',
  Status: 'Complete',
  From: 'Sam Sample',
  'Funding Source': 'Venmo balance',
  ...more,
});

const statement = (rows: Cells[]) =>
  [
    'Account Statement - (@sam-sample)',
    'Account Activity',
    COLUMNS.join(','),
    ...rows.map((row) => COLUMNS.map((c) => row[c] ?? '').join(',')),
  ].join('\n');

const byId = async (api: WorkerApi, id: string): Promise<Transaction> =>
  (await api.dataset()).transactions.find((t) => t.id === id)!;

test('names the bank payment, keeps the rest in a Venmo account, and can be undone', async ({
  page,
  api,
}) => {
  const before = await api.dataset();
  const bank = before.transactions.find(
    (t) => /venmo/i.test(t.rawName) && t.accountId === 'acc_checking' && t.amount < 0,
  )!;
  const dollars = (-bank.amount / 100).toFixed(2);
  const csv = statement([
    { 'Beginning Balance': '$10.00' },
    payment(1, bank.date, {
      To: 'Priya Nair',
      Note: 'Pizza night',
      'Amount (total)': `- $${dollars}`,
      'Funding Source': 'Sample Bank Checking *4321',
    }),
    payment(2, bank.date, { To: 'Leo Park', Note: 'Movie tickets', 'Amount (total)': '- $23.40' }),
    payment(3, addDays(bank.date, 1), {
      From: 'Ana Ruiz',
      To: 'Sam Sample',
      Note: 'Her half of the taxi',
      'Amount (total)': '+ $50.00',
      'Funding Source': '',
    }),
    { 'Ending Balance': '$36.60' },
  ]);

  await open(page, '/import', 'screen-import');
  await page.getByTestId('import-open-venmo').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-venmo-choose').click();
  await (
    await chooser
  ).setFiles({
    name: 'VenmoStatement_November_2026.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(page.getByTestId('import-venmo-sheet')).toHaveCount(0);
  await page.getByTestId('import-preview').click();
  await expect(page.getByTestId('import-counts')).toContainText("1 on your bank's list");
  await expect(page.getByTestId('import-said').first()).toContainText(
    'Your bank already lists 1 of these payments. It gets the name and the note, and nothing is added twice.',
  );
  await expect(page.getByTestId('import-confirm')).toHaveText('Import 3 rows');
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result')).toContainText(
    "2 added, 0 already there, 0 left out. 1 payment on your bank's list got the name and the note.",
  );

  const after = await api.dataset();
  const venmo = after.accounts.find((a) => a.name === 'Venmo')!;
  expect(venmo.balance).toBe(3_660);
  const inVenmo = after.transactions.filter((t) => t.accountId === venmo.id);
  expect(inVenmo.map((t) => [t.name, t.notes, t.amount]).sort()).toEqual([
    ['Ana Ruiz', 'Her half of the taxi', 5_000],
    ['Leo Park', 'Movie tickets', -2_340],
  ]);
  expect(await byId(api, bank.id)).toMatchObject({
    name: 'Priya Nair',
    notes: 'Pizza night',
    rawName: bank.rawName,
    amount: bank.amount,
  });
  expect(after.transactions).toHaveLength(before.transactions.length + 2);

  await page.getByTestId('import-undo').click();
  await page.getByTestId('import-undo-confirm').click();
  await expect(page.getByTestId('import-undone')).toContainText('Removed 2 transactions');
  expect(await byId(api, bank.id)).toMatchObject({ name: bank.name, notes: bank.notes });
  expect((await api.dataset()).transactions).toHaveLength(before.transactions.length);
});
