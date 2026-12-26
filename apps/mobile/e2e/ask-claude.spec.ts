import type { Page } from '@playwright/test';
import { expect, open, test } from './fixtures';

/**
 * Handing a question to Claude, which looks things up here through its Passbook
 * connector, and finding what it saved on coming back. claude.ai is a blank
 * page of our own in these tests: nothing is sent to it.
 */
async function handedOver(page: Page, press: () => Promise<void>): Promise<URL> {
  const opened = page.context().waitForEvent('page');
  await press();
  const claude = await opened;
  await claude.waitForURL('https://claude.ai/**');
  const url = new URL(claude.url());
  await claude.close();
  return url;
}

test('opens Claude with the question filled in', async ({ page }) => {
  await page
    .context()
    .route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: 'Claude' }));

  await open(page, '/ask', 'screen-ask');
  const words = 'What did I spend at "Trader Joe\'s" & Costco, in % of all groceries?';
  await page.getByTestId('ask-question').fill(words);
  const first = await handedOver(page, () => page.getByTestId('ask-claude').click());
  expect(first.pathname).toBe('/new');
  expect(first.searchParams.get('q')).toBe(`${words}\n\nUse my Passbook connector for this.`);
  // It stays, to ask it here too.
  await expect(page.getByTestId('ask-question')).toHaveValue(words);

  await open(page, '/', 'screen-dashboard');
  await page.getByTestId('ask-entry').first().click();
  await page.getByTestId('assistant-text').fill('Split the last Costco run with my roommates');
  const second = await handedOver(page, () => page.getByTestId('assistant-claude').click());
  expect(second.searchParams.get('q')).toMatch(/^Split the last Costco run with my roommates\n/);
  await expect(page.getByTestId('assistant-text')).toBeHidden();
});

test('shows what was saved elsewhere when you come back', async ({ page, api }) => {
  // The page's own clock, so that nobody waits for the minute between two loads.
  await page.clock.install();
  await open(page, '/transactions', 'screen-transactions');
  const newest = (await api.dataset()).transactions
    .filter((t) => !t.splitParentId && !t.pending)
    .sort((a, b) => b.date.localeCompare(a.date))[0]!;
  const row = page.getByTestId(`txn-${newest.id}`).first();
  await expect(row).toContainText(newest.name);

  const look = (state: 'hidden' | 'visible') =>
    page.evaluate((now) => {
      Object.defineProperty(document, 'visibilityState', { value: now, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await look('hidden');
  await api.send('PATCH', `/v1/transactions/${newest.id}`, { name: 'Renamed by Claude' });
  await page.clock.fastForward('02:00');
  await expect(row).toContainText(newest.name);
  await look('visible');
  await page.clock.fastForward(1_000);
  await expect(row).toContainText('Renamed by Claude');
  await api.send('PATCH', `/v1/transactions/${newest.id}`, { name: newest.name });
});
