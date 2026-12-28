import { expect, isPhone, open, picture, test } from './fixtures';

/** The search in Settings finds single settings, also by other words and misspelt, and leads to them. */

test('a setting is found by another word, opened, scrolled to and tinted', async ({ page }) => {
  await open(page, '/settings', 'screen-settings');
  const field = page.getByTestId('settings-search').last();
  await field.fill('negatve');
  const row = page.getByTestId('settings-found-belowZero');
  await expect(row).toBeVisible();
  await picture(page, 'settings-search-slip');
  await row.click();
  const spot = page.getByTestId('spot-belowZero');
  await expect(spot).toBeVisible();
  await expect(spot.getByTestId('setting-tint')).toBeVisible();
  await expect(spot).toBeInViewport({ ratio: 1 });
  if (process.env.E2E_PICTURES_DIR)
    await page.screenshot({
      path: `${process.env.E2E_PICTURES_DIR}/settings-found-${page.viewportSize()!.width}.png`,
    });
});

test('it scrolls to one far down on its page', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 480 });
  await open(page, '/settings', 'screen-settings');
  await page.getByTestId('settings-search').last().fill('what you want help with');
  await page.getByTestId('settings-found-homeGoals').click();
  const spot = page.getByTestId('spot-homeGoals');
  await expect(spot.getByTestId('setting-tint')).toBeVisible();
  await expect(spot).toBeInViewport({ ratio: 0.9 });
});

test('nonsense says that there is nothing, and a cross brings the list back', async ({ page }) => {
  await open(page, '/settings', 'screen-settings');
  await page.getByTestId('settings-search').last().fill('xylophone');
  await expect(page.getByTestId('settings-search-none')).toBeVisible();
  await picture(page, 'settings-search-none');
  await page.getByTestId('settings-search-clear').click();
  await expect(page.getByTestId('settings-display').last()).toBeVisible();
  if (isPhone(page)) await expect(page.getByTestId('look-warm').last()).toBeVisible();
  await picture(page, 'settings-top');
});

test('Activity is found, and Status by what it shows', async ({ page }) => {
  await open(page, '/settings', 'screen-settings');
  const field = page.getByTestId('settings-search').last();
  await field.fill('activity');
  await expect(page.getByTestId('settings-found-activity')).toBeVisible();
  await picture(page, 'settings-search-activity');
  await field.fill('problems');
  await page.getByTestId('settings-found-status').click();
  await expect(page.getByTestId('screen-status')).toBeVisible();
});
