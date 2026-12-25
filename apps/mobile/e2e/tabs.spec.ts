import type { Page } from '@playwright/test';
import { expect, open, test } from './fixtures';

/**
 * Every tab is built in the background, so the first tap on it opens it at
 * once. The router only makes the others see-through: they went on costing
 * time in every frame of a scroll, and the Tab key still reached their buttons.
 */

/** The first transaction row in view, by its test id. */
const firstRow = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid=screen-transactions] [data-testid]')]
      .filter((el) => /^txn-/.test(el.dataset.testid ?? ''))
      .map((el) => ({ id: el.dataset.testid, top: el.getBoundingClientRect().top }))
      .filter((row) => row.top > 200)
      .sort((a, b) => a.top - b.top)
      .at(0),
  );

test('a page opened from a tab is there at once, and the tabs under it keep still', async ({
  page,
}) => {
  await open(page, '/budgets', 'screen-budgets');
  const list = page.getByTestId('screen-transactions');
  await expect(list).toBeAttached();
  const rows = () => list.locator('[data-testid^=txn-]').count();
  await expect.poll(rows).toBeGreaterThan(5);
  await page.waitForTimeout(500);
  const before = await rows();

  // Counts the frames that show no page at all.
  await page.evaluate(() => {
    const counted = window as unknown as { empty: number };
    counted.empty = 0;
    const frame = () => {
      const pages = [...document.querySelectorAll('[data-testid^=screen-]')];
      if (!pages.some((p) => p.checkVisibility({ visibilityProperty: true }))) counted.empty += 1;
      requestAnimationFrame(frame);
    };
    frame();
  });
  await page.getByTestId('screen-budgets').getByText('Restaurants', { exact: true }).click();
  await expect(page.getByTestId('screen-category')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { empty: number }).empty)).toBe(0);

  // Out of sight every row measured nothing, so the list went on until it had drawn them all.
  await page.waitForTimeout(1000);
  expect(await rows()).toBe(before);
  await page.goBack();
  await expect(page.getByTestId('screen-budgets')).toBeVisible();
  expect(await rows()).toBe(before);
});

test('a tab you are not on is out of reach, and is as you left it when you return', async ({
  page,
}) => {
  await open(page, '/transactions', 'screen-transactions');
  const budgets = page.getByTestId('screen-budgets');
  await expect(budgets).toBeAttached();
  await expect(budgets).toBeHidden();

  // Scroll the list, then leave it.
  const box = (await page.locator('[data-testid^=txn-]').first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const start = await firstRow(page);
  await page.mouse.wheel(0, 1500);
  await expect.poll(async () => (await firstRow(page))?.id).not.toBe(start?.id);
  await page.waitForTimeout(500);
  const left = await firstRow(page);

  await page.getByTestId('tab-budgets').click();
  await expect(budgets).toBeVisible();
  await expect(page.getByTestId('screen-transactions')).toBeHidden();

  await page.getByTestId('tab-transactions').click();
  await expect(page.getByTestId('screen-transactions')).toBeVisible();
  expect(await firstRow(page)).toEqual(left);
  await expect(budgets).toBeHidden();
});
