import type { Page } from '@playwright/test';
import { monthOf, todayLocal } from '@manaclaude/shared';
import { expect, open, pickDate, test } from './fixtures';

/**
 * What you tell the spending plan and the payoff plan is kept by the real
 * local Worker, and the plans go by it.
 */

const openPlan = async (page: Page) => {
  await open(page, '/budgets', 'screen-budgets');
  await page.getByRole('radio', { name: 'Spending plan' }).click();
  await expect(page.getByTestId('plan-remaining')).toBeVisible();
};

/** "$1,234" to 1234, below zero when the plan says it is over. */
const left = async (page: Page): Promise<number> => {
  const size = Number((await page.getByTestId('plan-remaining').innerText()).replace(/[^\d]/g, ''));
  return (await page.getByText(/^Over the plan in /).count()) > 0 ? -size : size;
};

test('an income and a planned cost change what is left to spend', async ({ page, api }) => {
  const today = todayLocal();
  const month = monthOf(today);
  const settings = async () => (await api.dataset()).settings;

  await openPlan(page);
  await page.getByTestId('plan-income').click();
  await page.getByTestId('plan-income-sheet-input').fill('20000');
  await page.getByTestId('plan-income-sheet-save').click();
  await expect
    .poll(async () => (await settings()).plannedIncome?.[month])
    .toEqual({ amount: 2_000_000, currency: 'USD' });
  await expect(page.getByTestId('plan-income-sheet')).toHaveCount(0);
  const before = await left(page);
  expect(before).toBeGreaterThan(400);

  await page.getByTestId('planned-cost-add').click();
  await page.getByTestId('planned-cost-name').fill('Flight home');
  await page.getByTestId('planned-cost-amount').fill('400');
  await pickDate(page, 'planned-cost-date', today);
  await page.getByTestId('planned-cost-save').click();
  await expect.poll(async () => (await settings()).plannedCosts?.length).toBe(1);
  const [cost] = (await settings()).plannedCosts!;
  expect(cost).toMatchObject({ name: 'Flight home', amount: 40_000, currency: 'USD', date: today });
  await expect.poll(() => left(page)).toBe(before - 400);

  // From the Worker again: the money for it is still set aside.
  await openPlan(page);
  expect(await left(page)).toBe(before - 400);
  await page.getByTestId(`planned-cost-tick-${cost!.id}`).click();
  await expect.poll(() => left(page)).toBe(before);

  await page.getByTestId(`planned-cost-${cost!.id}`).click();
  await page.getByTestId('planned-cost-delete').click();
  await expect.poll(async () => (await settings()).plannedCosts).toEqual([]);
  await expect(page.getByTestId('planned-cost-sheet')).toHaveCount(0);
  await page.getByTestId('plan-income').click();
  await page.getByTestId('plan-income-sheet-clear').click();
  await expect.poll(async () => (await settings()).plannedIncome).toEqual({});
});

test('a card with its day, smallest payment and rate gets a payoff plan', async ({ page, api }) => {
  const terms = async () => (await api.dataset()).settings.debtTerms?.acc_card_travel;

  await open(page, '/accounts/acc_card_travel', 'debt-section');
  await page.getByTestId('debt-due').click();
  await page.getByTestId('debt-day').fill('28');
  await page.getByTestId('debt-minimum').fill('40');
  await page.getByTestId('debt-rate').fill('21.49');
  await page.getByTestId('debt-save').click();
  await expect.poll(terms).toEqual({ dueDay: 28, minimum: 4_000, interestRate: '21.49' });

  await open(page, '/networth/debts', 'screen-debts');
  await expect(page.getByTestId('debt-acc_card_travel')).toContainText('21.49%');
  await expect(page.getByTestId('payoff-when')).toBeVisible();
  await expect(page.getByTestId('payoff-step-acc_card_travel')).toBeVisible();

  await api.send('PATCH', '/v1/settings', { debtTerms: {} });
});
