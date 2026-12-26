import { expect, open, picture, test } from './fixtures';

/** What a page says when something has to be set up first, and what a form starts with. */

test('the AI page says that no backend is set, and leads to where to set it', async ({ page }) => {
  // As after the app's data was cleared.
  await page.addInitScript(() => {
    localStorage.removeItem('passbook.backendUrl');
    localStorage.removeItem('passbook.apiToken');
  });
  await page.goto('/settings/ai');
  const missing = page.getByTestId('ai-no-backend').last();
  await expect(missing).toContainText("isn't connected to one on this device");
  await picture(page, 'ai-no-backend');
  // The services are there to read, and can't be picked yet.
  await expect(page.getByTestId('ai-service-anthropic').last()).toBeVisible();
  await expect(page.getByTestId('ai-key')).toHaveCount(0);
  await page.getByTestId('needs-backend-open').last().click();
  await expect(page.getByTestId('screen-settings-backend')).toBeVisible();
});

test('a form starts in dollars when the app is shown in rupees', async ({ page, api }) => {
  const { displayCurrencyMode } = (await api.dataset()).settings;
  await api.send('PATCH', '/v1/settings', { displayCurrencyMode: 'INR' });
  try {
    await open(page, '/', 'screen-dashboard');
    await expect(page.getByTestId('currency-chip').first()).toContainText('INR');
    await page.getByTestId('cash-quick-add').first().click();
    await expect(page.getByTestId('cash-amount').last()).toHaveText('$0');
    await picture(page, 'cash-in-dollars', page.getByTestId('cash-sheet').last());
  } finally {
    await api.send('PATCH', '/v1/settings', { displayCurrencyMode });
  }
});
