import type { Page } from '@playwright/test';
import type { Look, Settings } from '@manaclaude/shared';
import { LOOK_TOKENS } from '../src/design/tokens';
import { expect, isPhone, open, test } from './fixtures';

/**
 * A look is colours, text sizes and spacing. In a browser only the colours used
 * to follow a change: text kept the sizes of the look it was first drawn in,
 * and after a reload always Midnight's, so Compact was never compact there.
 */

const LOOKS = ['compact', 'warm', 'midnight'] as const;

/** Text on the page in a size this look doesn't have. */
async function strayText(page: Page, look: Look): Promise<string[]> {
  const sizes = Object.values(LOOK_TOKENS[look].type).map((t) => t.fontSize);
  return page.evaluate((own) => {
    const stray: string[] = [];
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const el = texts.currentNode.parentElement;
      const text = texts.currentNode.textContent?.trim();
      if (!text || !el?.checkVisibility() || ['SCRIPT', 'STYLE'].includes(el.tagName)) continue;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      if (!own.includes(size)) stray.push(`${size}px "${text.slice(0, 40)}"`);
    }
    return stray;
  }, sizes);
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request, backend }) => {
  // Put the Worker's look back for the specs that run after this one.
  await request.patch(`${backend.url}/v1/settings`, {
    headers: { authorization: `Bearer ${backend.token}`, 'content-type': 'application/json' },
    data: JSON.stringify({ look: 'midnight', colorScheme: 'system' }),
  });
});

test('a look chosen on another device brings its text sizes, now and after a reload', async ({
  page,
  api,
}) => {
  for (const look of LOOKS) {
    await api.send('PATCH', '/v1/settings', { look });
    for (const visit of ['the first visit', 'the next one']) {
      await open(page, '/', 'screen-dashboard');
      await expect.poll(() => strayText(page, look), `${look}, ${visit}`).toEqual([]);
    }
  }
});

test('changing the look redraws the page you are on and keeps your place', async ({
  page,
  api,
}) => {
  await open(page, '/', 'screen-dashboard');
  await page.getByTestId(isPhone(page) ? 'open-settings' : 'tab-settings').click();
  for (const look of LOOKS) {
    await page.getByTestId(`look-${look}`).click();
    await expect
      .poll(async () => (await api.get<Settings>('/v1/settings')).look, 'saved')
      .toBe(look);
    await expect.poll(() => strayText(page, look), look).toEqual([]);
    await expect(page).toHaveURL(/\/settings$/);
  }
  await page.getByTestId('look-compact').click();
  await expect.poll(() => strayText(page, 'compact')).toEqual([]);
  await page.goBack();
  await expect(page.getByTestId('screen-dashboard')).toBeVisible();
  await expect.poll(() => strayText(page, 'compact')).toEqual([]);
});
