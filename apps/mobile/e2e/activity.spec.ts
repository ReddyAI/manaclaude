import { expect, open, picture, test } from './fixtures';

/**
 * The record of changes on the real Worker: what is changed in the app is in
 * Activity with what it was before, and on the transaction itself. Everything
 * is changed through the app's own screens or the same requests they send.
 */

test('a change is in Activity and in the History of its transaction', async ({ page, api }) => {
  const { transactions } = await api.dataset();
  // Not one that another test looks for by its name; it gets its own back in the end.
  const txn = transactions.find((t) => t.name === 'Farmers market')!;
  await api.send('PATCH', `/v1/transactions/${txn.id}`, { name: 'E2E Corner Florist' });
  await api.send('PATCH', `/v1/transactions/${txn.id}`, { notes: 'Tulips for the hall' });

  await open(page, '/settings', 'screen-settings');
  await page.getByTestId('settings-activity').click();
  await expect(page.getByTestId('screen-activity')).toBeVisible();
  const list = page.getByTestId('screen-activity');
  await expect(list.getByText('Name: E2E Corner Florist', { exact: false })).toBeVisible();
  await expect(list.getByText(`before ${txn.name}`, { exact: false }).first()).toBeVisible();
  await picture(page, 'activity');

  // Only bills: this one isn't among them. Then found again by a word.
  await page.getByTestId('activity-what-bills').click();
  await expect(list.getByText('Name: E2E Corner Florist', { exact: false })).toHaveCount(0);
  await page.getByTestId('activity-what-bills').click();
  await page.getByTestId('activity-search').fill('corner flor');
  await expect(list.getByText('Name: E2E Corner Florist', { exact: false })).toBeVisible();
  await page.getByTestId('activity-search').fill('nothing is called this');
  await expect(page.getByTestId('activity-empty')).toBeVisible();
  await picture(page, 'activity-nothing-found');

  // The same two changes, and no others, on the transaction.
  await open(page, `/transactions/${txn.id}`, 'transaction-detail');
  const sheet = page.getByTestId('transaction-detail');
  await sheet.getByTestId('item-history-show').click();
  const history = sheet.getByTestId('item-history');
  await expect(history.getByText('Notes: Tulips for the hall', { exact: false })).toBeVisible();
  await expect(history.getByText('Name: E2E Corner Florist', { exact: false })).toBeVisible();
  await history.scrollIntoViewIfNeeded();
  await picture(page, 'transaction-history', sheet);
  await api.send('PATCH', `/v1/transactions/${txn.id}`, { name: txn.name, notes: null });
});

test('an amount that changed is said in its currency, and found the way it is shown', async ({
  page,
  api,
}) => {
  // Years ahead, where no other test looks.
  const month = '2031-01';
  const budget = (amount: number) =>
    api.send('PUT', '/v1/budgets', {
      ...{ categoryId: 'cat_groceries', month, amount, currency: 'USD' },
      ...{ rollover: false, flexType: null },
    });
  await budget(40_000);
  await budget(51_250);

  await open(page, '/activity', 'screen-activity');
  const list = page.getByTestId('screen-activity');
  const line = list.getByText('Amount: $512.50, before $400.00');
  // The row of when it was added holds only the first amount.
  const added = list.getByText('Amount: $400.00', { exact: true });
  await expect(line).toBeVisible();
  await expect(added).toBeVisible();
  await page.getByTestId('activity-search').fill('$512.50');
  await expect(added).toHaveCount(0);
  await expect(line).toBeVisible();
  await picture(page, 'activity-amount');
  await api.send('DELETE', `/v1/budgets/${month}/cat_groceries`);
});
