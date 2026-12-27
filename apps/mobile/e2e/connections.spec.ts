import { expect, open, picture, test } from './fixtures';

/** Accounts, Connections: your own logins and nothing else; and what can be linked now on Add account. */

test('Connections has your logins, not every connector there is', async ({ page, api }) => {
  const { connections } = await api.dataset();
  expect(connections.length).toBeGreaterThan(0);
  await open(page, '/accounts', 'screen-accounts');
  await page.getByRole('radio', { name: 'Connections' }).click();
  await expect(page.getByTestId('add-linked-account')).toBeVisible();
  for (const c of connections) await expect(page.getByTestId(`connection-${c.id}`)).toBeVisible();
  await expect(page.getByText('Unavailable')).toHaveCount(0);
  await expect(page.getByText(/Teller/)).toHaveCount(0);
  await picture(page, 'connections');
});

test('Add account folds away what needs a key and other countries', async ({ page }) => {
  await open(page, '/link', 'screen-link');
  await expect(page.getByTestId('link-import')).toBeVisible();
  // The Worker here has no keys at all, so the services that need one are folded away.
  const setup = page.getByTestId('link-fold-setup');
  await expect(setup).toBeVisible();
  await expect(page.getByTestId('link-bank-plaid')).toHaveCount(0);
  await expect(page.getByText(/Teller/)).toHaveCount(0);
  await picture(page, 'link-folded');
  await setup.click();
  await expect(page.getByTestId('link-bank-plaid')).toBeVisible();
  await page.getByTestId('link-fold-abroad').click();
  await expect(page.getByTestId('link-bank-akahu')).toBeVisible();
  await picture(page, 'link-unfolded');
});
