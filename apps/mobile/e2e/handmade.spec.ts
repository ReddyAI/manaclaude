import type { FinanceDataset } from '@manaclaude/shared';
import { expect, open, test } from './fixtures';

/**
 * Things made by hand on the real local Worker: a subscription added and
 * deleted on Recurring, and a tag made from a transaction's edit sheet. Each
 * step is read back from GET /v1/dataset.
 */
test.describe.configure({ mode: 'serial' });

test('a subscription added by hand, then deleted', async ({ page, api }) => {
  await open(page, '/recurring', 'screen-recurring');
  await page.getByTestId('recurring-add').click();
  await page.getByTestId('add-recurring-name').fill('E2E invented gym');
  await page.getByTestId('add-recurring-amount').fill('25');
  await page.getByTestId('add-recurring-account-acc_checking').click();
  const posted = page.waitForResponse(
    (r) => r.url().endsWith('/v1/recurring') && r.request().method() === 'POST',
  );
  await page.getByTestId('add-recurring-save').click();
  expect((await posted).status()).toBe(201);

  const made = (await api.dataset()).recurring.find((r) => r.name === 'E2E invented gym');
  expect(made).toMatchObject({
    kind: 'subscription',
    frequency: 'monthly',
    expectedAmount: -2_500,
    currency: 'USD',
    accountId: 'acc_checking',
    detectedBy: 'user',
    status: 'active',
  });
  expect(made!.id).toMatch(/^rec_user_[a-z0-9]{20}$/);

  // Once the form has slid away the focus goes back to the button that opened it, and the page
  // scrolls up to that button. A press on a row further down has to wait for it.
  await expect(page.getByTestId('recurring-add')).toBeFocused();
  await page.getByTestId(`recurring-${made!.id}`).click();
  await expect(page.getByTestId('screen-bill')).toBeVisible();
  await expect(page.getByText('Every month, added by you')).toBeVisible();
  await page.getByTestId('recurring-delete-start').click();
  await page.getByTestId('recurring-delete').click();
  await expect(page.getByTestId('screen-recurring')).toBeVisible();
  await expect(page.getByTestId(`recurring-${made!.id}`)).toHaveCount(0);
  expect((await api.dataset()).recurring.some((r) => r.id === made!.id)).toBe(false);
});

test('a tag made from a transaction, saved on it', async ({ page, api }) => {
  const data: FinanceDataset = await api.dataset();
  const txn = [...data.transactions]
    .filter((t) => t.amount < 0 && !t.isSplitParent && !t.splitParentId && !t.transferLinkId)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))[0]!;

  await open(page, '/transactions', 'screen-transactions');
  await page.getByTestId(`txn-${txn.id}`).click();
  await page.getByTestId('edit-transaction').click();
  await page.getByTestId('edit-new-tag-name').fill('E2E trip 2027');
  const put = page.waitForResponse(
    (r) => /\/v1\/tags\/tag_[a-z0-9]{20}$/.test(r.url()) && r.request().method() === 'PUT',
  );
  await page.getByTestId('edit-new-tag-add').click();
  expect((await put).status()).toBe(201);
  await page.getByTestId('edit-save').click();

  await expect
    .poll(async () => {
      const after = await api.dataset();
      const tag = after.tags.find((t) => t.name === 'E2E trip 2027');
      const saved = after.transactions.find((t) => t.id === txn.id);
      return tag && saved?.tagIds.includes(tag.id) ? tag.id : null;
    })
    .toMatch(/^tag_[a-z0-9]{20}$/);
});
