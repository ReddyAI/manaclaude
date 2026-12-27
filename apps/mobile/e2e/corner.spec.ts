import type { Page } from '@playwright/test';
import { expect, isPhone, open, picture, test } from './fixtures';

/**
 * On a phone Settings is at the top right of every page and the AI at the
 * bottom right, above the round button for cash where that is. A wide screen
 * has Settings in its sidebar and the AI in the header.
 */

const PAGES: [route: string, screen: string, cash: boolean][] = [
  ['/', 'screen-dashboard', true],
  ['/transactions', 'screen-transactions', true],
  ['/budgets', 'screen-budgets', false],
  ['/accounts', 'screen-accounts', false],
  ['/networth', 'screen-networth', false],
  ['/passes', 'screen-passes', false],
  ['/networth/investments/activity', 'screen-investment-activity', false],
];

/** Scrolls whatever scrolls on the page to its end, and gives where the last thing in it stops. */
const endOf = (page: Page, screen: string) =>
  page
    .getByTestId(screen)
    .first()
    .evaluate(async (root) => {
      const scroller = [...root.querySelectorAll('*')]
        .filter((e) => {
          const { overflowY } = getComputedStyle(e);
          return /auto|scroll/.test(overflowY) && e.scrollHeight > e.clientHeight + 1;
        })
        .sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (!scroller) return null;
      // A long list finds out how long it is as it goes.
      for (let i = 0; i < 40; i += 1) {
        scroller.scrollTop = scroller.scrollHeight;
        await new Promise((r) => setTimeout(r, 50));
      }
      const texts = [...scroller.querySelectorAll('*')].filter((e) =>
        [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()),
      );
      return Math.max(...texts.map((e) => e.getBoundingClientRect().bottom));
    });

for (const width of [360, null]) {
  test(`Settings and the AI are where they belong${width ? ` at ${width} px` : ''}`, async ({
    page,
  }) => {
    test.skip(width !== null && !isPhone(page), 'a narrow phone');
    if (width) await page.setViewportSize({ width, height: 780 });
    const phone = isPhone(page);
    for (const [route, screen, cash] of PAGES) {
      await open(page, route, screen);
      const at = page.getByTestId(screen).first();
      const ai = at.getByTestId('ask-entry');
      await expect(ai).toBeVisible();
      await expect(at.getByTestId('open-settings')).toHaveCount(phone ? 1 : 0);
      const { width: across, height: down } = page.viewportSize()!;
      const box = (await ai.boundingBox())!;
      expect(box.x, route).toBeGreaterThan(across * 0.7);
      if (!phone) {
        expect(box.y, route).toBeLessThan(down * 0.2);
        continue;
      }
      const gear = (await at.getByTestId('open-settings').boundingBox())!;
      expect(gear.x, route).toBeGreaterThan(across * 0.8);
      expect(gear.y, route).toBeLessThan(down * 0.2);
      expect(box.y, route).toBeGreaterThan(down * 0.6);
      if (cash) {
        const plus = (await at.getByTestId('cash-quick-add').boundingBox())!;
        expect(box.y + box.height, route).toBeLessThan(plus.y);
        expect(box.width, route).toBeLessThan(plus.width);
      }
      await picture(page, `corner-${width ?? 'usual'}${route.replace(/\//g, '-')}`);
      const end = await endOf(page, screen);
      if (end !== null) expect(end, `${route}: the end is clear of it`).toBeLessThan(box.y);
    }
  });
}

test('Back in Settings returns to where the gear was pressed', async ({ page }) => {
  test.skip(!isPhone(page), 'a wide screen has Settings in its sidebar');
  await open(page, '/accounts', 'screen-accounts');
  await page.getByTestId('screen-accounts').getByTestId('open-settings').click();
  const settings = page.getByTestId('screen-settings').last();
  await expect(settings).toBeVisible();
  await expect(settings.getByTestId('open-settings')).toHaveCount(0);
  await settings.getByTestId('back-action').click();
  await expect(page.getByTestId('screen-accounts')).toBeVisible();

  await open(page, '/passes', 'screen-passes');
  await page.getByTestId('screen-passes').getByTestId('open-settings').click();
  await expect(settings).toBeVisible();
  await settings.getByTestId('back-action').click();
  await expect(page.getByTestId('screen-passes')).toBeVisible();
});

test('the AI button is gone while rows are picked or reviewed', async ({ page }) => {
  test.skip(!isPhone(page), 'it is in the header on a wide screen');
  await open(page, '/transactions/review', 'screen-review');
  await expect(page.getByTestId('screen-review').getByTestId('ask-entry')).toHaveCount(0);
});
