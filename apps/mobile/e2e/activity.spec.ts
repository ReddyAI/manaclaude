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
