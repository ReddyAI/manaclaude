import { expect, isPhone, open, pickDate, picture, test } from './fixtures';

/**
 * Block W: the range of outcomes on Planning. The same inputs give the same
 * answer after a reload, it says it is an estimate, and with the CPU slowed
 * to roughly a phone's speed a changed setting updates it quickly.
 */

test('range of outcomes: repeatable, an estimate, and quick to update', async ({
  page,
  api,
}, info) => {
  // Planning starts from the investment accounts the Worker has.
  const data = await api.dataset();
  expect(data.accounts.some((a) => a.type === 'brokerage' || a.type === 'retirement')).toBe(true);

  await open(page, '/planning', 'screen-planning');
  const chance = page.getByTestId('mc-chance');
  await expect(chance).toHaveText(/^(\d+%|less than 1%|more than 99%)$/);
  const first = await chance.textContent();
  const p50 = await page.getByTestId('mc-p50').textContent();
  await expect(page.getByTestId('mc-note')).toContainText('An estimate, not a promise.');
  await expect(page.getByTestId('mc-chart')).toBeVisible();

  await open(page, '/planning', 'screen-planning');
  await expect(chance).toHaveText(first!);
  await expect(page.getByTestId('mc-p50')).toHaveText(p50!);

  // About a mid-range phone: Chromium's CPU slowed four times.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const field = page.getByTestId('plan-field-volatility');
  await field.fill('35');
  const start = Date.now();
  await field.blur();
  await expect(page.getByTestId('mc-note')).toContainText('35% swings');
  const ms = Date.now() - start;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  info.annotations.push({ type: 'update time at 4x CPU slowdown', description: `${ms} ms` });
  console.warn(`[${info.project.name}] range of outcomes updated in ${ms} ms at 4x CPU slowdown`);
  expect(ms).toBeLessThan(2_000);
});

/**
 * Goals made, changed and deleted from Planning, each step read back from the
 * real local Worker. The new goal's id is made by the app.
 */
test('goals: add, change and delete, read back from the backend', async ({ page, api }) => {
  const before = (await api.dataset()).goals.map((g) => g.id);

  await open(page, '/planning', 'screen-planning');
  await page.getByTestId('goal-add').click();
  await page.getByTestId('goal-name').fill('E2E invented car');
  await page.getByTestId('goal-target').fill('20000');
  await pickDate(page, 'goal-date', '2028-06-30');
  await page.getByTestId('goal-progress').fill('1500');
  const put = page.waitForResponse(
    (r) => /\/v1\/goals\/goal_[a-z0-9]{24}$/.test(r.url()) && r.request().method() === 'PUT',
  );
  await page.getByTestId('goal-save').click();
  expect((await put).status()).toBe(201);

  const made = (await api.dataset()).goals.find((g) => !before.includes(g.id));
  expect(made).toMatchObject({
    name: 'E2E invented car',
    kind: 'savings',
    targetAmount: 2_000_000,
    currency: 'USD',
    targetDate: '2028-06-30',
    accountIds: [],
    manualProgress: 150_000,
  });
  await expect(page.getByTestId(`goal-${made!.id}`)).toContainText('E2E invented car');

  await page.getByTestId(`goal-edit-${made!.id}`).click();
  await page.getByTestId('goal-target').fill('25000');
  await page.getByTestId('goal-save').click();
  await expect
    .poll(async () => (await api.dataset()).goals.find((g) => g.id === made!.id)?.targetAmount)
    .toBe(2_500_000);

  await page.getByTestId(`goal-edit-${made!.id}`).click();
  await page.getByTestId('goal-delete').click();
  await expect(page.getByTestId('goal-delete-confirm')).toBeVisible();
  await page.getByTestId('goal-delete').click();
  await expect(page.getByTestId(`goal-${made!.id}`)).toHaveCount(0);
  expect((await api.dataset()).goals.map((g) => g.id).sort()).toEqual([...before].sort());
});

/** One way in on a phone, the sidebar on a computer, and the search in Settings on both. */
test('retirement: one way in, and the search in Settings leads there', async ({ page }) => {
  await open(page, '/settings', 'screen-settings');
  await page.getByTestId('settings-search').last().fill('retirement');
  await picture(page, 'settings-search-retirement');
  await page.getByTestId('settings-found-planning').click();
  await expect(page.getByTestId('screen-planning')).toBeVisible();
  const goals = (await page.getByTestId('goal-add').boundingBox())!;
  const age = (await page.getByTestId('fire-age').boundingBox())!;
  expect(goals.y).toBeLessThan(age.y);
  await picture(page, 'planning-goals-first');

  await open(page, '/settings/budgets', 'screen-settings-budgets');
  await expect(page.getByTestId('setting-flex')).toBeVisible();
  await expect(page.getByText('Retirement assumptions')).toHaveCount(0);
  await open(page, '/networth', 'screen-networth');
  await expect(page.getByText('Retirement and goals')).toHaveCount(0);
  if (!isPhone(page)) return;
  await open(page, '/accounts', 'screen-accounts');
  await page.getByTestId('open-planning').click();
  await expect(page.getByTestId('screen-planning')).toBeVisible();
});
