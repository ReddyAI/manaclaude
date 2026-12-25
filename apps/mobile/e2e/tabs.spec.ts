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
