import { readFileSync } from 'node:fs';
import { parseCsvTable, type FinanceDataset, type Transaction } from '@manaclaude/shared';
import { expect, open, test } from './fixtures';

/**
 * Work on transactions on the real local Worker: found ones get a category
 * together and go out as a spreadsheet, and one is split by hand and put back.
 */
test.describe.configure({ mode: 'serial' });

const plain = (t: Transaction) =>
  t.kind === 'regular' && t.amount < 0 && !t.pending && !t.isSplitParent && !t.splitParentId;

/** The shop with the most purchases, all in one category, that no other name contains. */
function busiest(data: FinanceDataset): { name: string; ids: string[]; categoryId: string } {
  const shops = new Map<string, Transaction[]>();
  for (const t of data.transactions) shops.set(t.name, [...(shops.get(t.name) ?? []), t]);
  const best = [...shops]
    .filter(([name, all]) => {
      const others = data.transactions.filter((t) => t.name !== name);
      const text = name.toLowerCase();
      return (
        all.every((t) => plain(t) && t.categoryId && t.categoryId === all[0]!.categoryId) &&
        !others.some((t) => `${t.name} ${t.rawName} ${t.notes}`.toLowerCase().includes(text))
      );
    })
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0]!;
  return { name: best[0], ids: best[1].map((t) => t.id), categoryId: best[1][0]!.categoryId! };
}

const NEW_CATEGORY = 'cat_household';

test('the transactions of a search get a category together, and go out as a spreadsheet', async ({
  page,
  api,
}) => {
  const before = await api.dataset();
  const shop = busiest(before);
  expect(shop.ids.length).toBeGreaterThan(2);
  const categories = async () => {
    const { transactions } = await api.dataset();
    return new Set(shop.ids.map((id) => transactions.find((t) => t.id === id)!.categoryId));
  };

  await open(page, '/transactions', 'screen-transactions');
  await page.getByLabel('Search transactions').fill(shop.name);
  await expect(page.getByTestId('transactions-found')).toHaveText(
    `${shop.ids.length} transactions`,
  );

  await page.getByTestId('open-view').click();
  const saved = page.waitForEvent('download');
  await page.getByTestId('view-export').click();
  const [header, ...rows] = parseCsvTable(
    readFileSync(await (await saved).path(), 'utf8').replace('\uFEFF', ''),
    ',',
  );
  expect(rows).toHaveLength(shop.ids.length);
  expect(new Set(rows.map((r) => r[header!.indexOf('Name')]))).toEqual(new Set([shop.name]));

  await page.getByTestId('view-select-all').click();
  await expect(page.getByTestId('table-selected')).toHaveText(`${shop.ids.length} selected`);
  for (const categoryId of [NEW_CATEGORY, shop.categoryId]) {
    await page.getByTestId('bulk-category').click();
    await page.getByTestId(`category-${categoryId}`).click();
    await expect(page.getByTestId('category-picker')).toHaveCount(0);
    await expect.poll(categories).toEqual(new Set([categoryId]));
  }
  // The rest kept theirs.
  const after = new Map((await api.dataset()).transactions.map((t) => [t.id, t.categoryId]));
  for (const t of before.transactions) expect(after.get(t.id), t.name).toBe(t.categoryId);
});

test('a purchase split by hand, and put back', async ({ page, api }) => {
  const data = await api.dataset();
  const whole = data.transactions
    .filter((t) => plain(t) && t.amount < -2_000 && !t.recurringId && t.categoryId !== NEW_CATEGORY)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))[0]!;
  const parts = async () =>
    (await api.dataset()).transactions
      .filter((t) => t.splitParentId === whole.id)
      .map((t) => [t.categoryId, t.amount]);

  await open(page, `/transactions/${whole.id}`, 'transaction-detail');
  await page.getByTestId('split-transaction').click();
  await page.getByTestId('hand-part-2-category').click();
  await page.getByTestId(`category-${NEW_CATEGORY}`).click();
  await page.getByTestId('hand-part-2-size').fill('7.25');
  await page.getByTestId('hand-split-confirm').click();
  await expect.poll(async () => (await parts()).length).toBe(2);
  expect((await parts()).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual(
    [
      [whole.categoryId, whole.amount + 725],
      [NEW_CATEGORY, -725],
    ].sort((a, b) => Number(a[1]) - Number(b[1])),
  );

  await open(page, `/transactions/${whole.id}`, 'transaction-detail');
  await page.getByTestId('undo-split').click();
  await expect.poll(async () => (await parts()).length).toBe(0);
  const back = (await api.dataset()).transactions.find((t) => t.id === whole.id);
  expect(back).toMatchObject({
    amount: whole.amount,
    categoryId: whole.categoryId,
    isSplitParent: false,
  });
});
