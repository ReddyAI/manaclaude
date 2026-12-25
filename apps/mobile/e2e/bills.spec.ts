import type { RecurringItem } from '@manaclaude/shared';
import { expect, open, test, type WorkerApi } from './fixtures';

/**
 * Bills on the real local Worker: one changed by hand keeps what was changed,
 * and a charge is put on a bill and taken off again.
 */
test.describe.configure({ mode: 'serial' });

const GYM = 'rec_gym';

const gym = async (api: WorkerApi): Promise<RecurringItem> =>
  (await api.dataset()).recurring.find((r) => r.id === GYM)!;

test('a bill changed by hand stays changed', async ({ page, api }) => {
  const before = await gym(api);
  const change = async (name: string, amount: string) => {
    await page.getByTestId('bill-edit').click();
    await page.getByTestId('edit-bill-name').fill(name);
    await page.getByTestId('edit-bill-amount').fill(amount);
    await page.getByTestId('edit-bill-save').click();
    await expect.poll(async () => (await gym(api)).name).toBe(name);
  };

  await open(page, `/recurring/${GYM}`, 'screen-bill');
  await change('Iron Works, all clubs', '52.50');
  expect(await gym(api)).toMatchObject({ expectedAmount: -5_250, frequency: before.frequency });

  // From the Worker again, as another phone would show it.
  await open(page, `/recurring/${GYM}`, 'screen-bill');
  await expect(page.getByTestId('bill-amount')).toContainText('$52.50');
  await expect(page.getByTestId('bill-charges')).toBeVisible();

  await change(before.name, (-before.expectedAmount / 100).toFixed(2));
  expect((await gym(api)).expectedAmount).toBe(before.expectedAmount);
});

test('a charge is put on a bill, and taken off again', async ({ page, api }) => {
  const data = await api.dataset();
  const before = await gym(api);
  const billOf = async (id: string) =>
    (await api.dataset()).transactions.find((t) => t.id === id)?.recurringId ?? null;
  const charge = data.transactions
    .filter(
      (t) =>
        t.accountId === before.accountId &&
        t.kind === 'regular' &&
        t.amount < 0 &&
        !t.pending &&
        !t.isSplitParent &&
        !t.splitParentId &&
        !t.recurringId &&
        t.date < before.lastDate!,
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))[0]!;

  await open(page, `/transactions/${charge.id}`, 'transaction-detail');
  await page.getByTestId('pick-bill').click();
  await page.getByTestId(`bill-pick-${GYM}`).click();
  await page.getByTestId('bill-alike-none').click();
  await page.getByTestId('bill-pick-save').click();
  await expect.poll(() => billOf(charge.id)).toBe(GYM);

  await open(page, `/recurring/${GYM}`, 'screen-bill');
  await expect(page.getByTestId(`bill-charge-${charge.id}`)).toBeVisible();

  await open(page, `/transactions/${charge.id}`, 'transaction-detail');
  await page.getByTestId('pick-bill').click();
  await page.getByTestId('bill-untie').click();
  await expect.poll(() => billOf(charge.id)).toBeNull();
  expect(await gym(api)).toMatchObject({
    nextDueDate: before.nextDueDate,
    lastDate: before.lastDate,
    expectedAmount: before.expectedAmount,
  });
});
