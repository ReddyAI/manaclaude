import type { FinanceDataset, ProblemsResponse } from '@manaclaude/shared';
import { expect, open, picture, test } from './fixtures';

/**
 * A page that can't be drawn: the rest of the app goes on, the real Worker gets the
 * report, and Status lists it. Rules breaks here because the answer with your data is
 * changed on its way: one rule is missing its inside, which no Worker sends.
 */

test('a page that breaks says so, and Status has the report', async ({ page, api, errors }) => {
  let broken = true;
  await page.route('**/v1/dataset', async (route) => {
    const res = await route.fetch();
    const data = (await res.json()) as FinanceDataset;
    if (broken) data.rules = [null as never];
    await route.fulfill({ response: res, json: data });
  });

  await open(page, '/rules', 'screen-broken');
  await expect(page.getByText('Something went wrong here')).toBeVisible();
  await expect(page.getByTestId('broken-noted')).toContainText(/It's problem \d+ in Settings/);
  await picture(page, 'page-broken');
  // The browser and React say it on the console, which is what this is about.
  expect(errors.join('\n')).toMatch(/TypeError/);
  errors.length = 0;

  await page.getByTestId('broken-home').click();
  await expect(page.getByTestId('screen-dashboard')).toBeVisible();

  const { problems } = await api.get<ProblemsResponse>('/v1/problems');
  const mine = problems.find((p) => p.page === 'rules')!;
  expect(mine).toMatchObject({ kind: 'page', name: 'TypeError', times: 1 });

  broken = false;
  await open(page, '/status', 'screen-status');
  const row = page.getByTestId(`problem-${mine.number}`);
  await expect(row).toContainText("Rules couldn't be shown");
  await row.scrollIntoViewIfNeeded();
  await picture(page, 'status-problems');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await row.getByTestId(`problem-${mine.number}-copy`).click();
  await expect(row.getByText('Copied')).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain(`problem ${mine.number}: a page couldn't be drawn.`);
  expect(text).toContain('opened rules');
});
