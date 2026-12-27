import { expect, open, picture, test } from './fixtures';
import { PLANTED } from './harness/plant';

/**
 * The exchange rate is one row in Settings, Display. Status has one line when
 * past rates are missing for money there really is: an INR expense from before
 * the oldest INR rate, and CHF with no rate at all. Every date is read back
 * from the Worker's own dataset.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const withYear = (d: string) =>
  `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

test('the rate is in Display, also at its old address', async ({ page }) => {
  await open(page, '/settings/rates', 'screen-settings-display');
  const row = page.getByTestId('spot-rate');
  await expect(row).toContainText(/1 USD = ₹\d+\.\d\d/);
  await expect(page.getByTestId('rate-note')).toContainText('Published');
  await expect(row.getByTestId('fx-refresh')).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await picture(page, 'settings-display');
  await expect(page.getByTestId('settings-rates')).toHaveCount(0);
});

test('Status says how far back the rates go, and which currency has none', async ({
  page,
  api,
}) => {
  const data = await api.dataset();
  const oldestRate = data.fxRates
    .filter((r) => r.base === 'INR' || r.quote === 'INR')
    .map((r) => r.date)
    .sort()[0]!;
  const oldestInr = data.transactions
    .filter((t) => t.currency === 'INR')
    .map((t) => t.date)
    .sort()[0]!;
  expect(data.transactions.some((t) => t.name === PLANTED.oldInrExpense)).toBe(true);
  expect(oldestInr < oldestRate).toBe(true);
  expect(data.fxRates.some((r) => r.base === 'CHF' || r.quote === 'CHF')).toBe(false);

  await open(page, '/status', 'screen-status');
  const line = page.getByTestId('status-rates-missing');
  await expect(line).toContainText(
    `INR rates go back to ${withYear(oldestRate)}, and your oldest INR entry is from ${withYear(oldestInr)}.`,
  );
  await expect(line).toContainText('There is no rate for CHF');
  await line.scrollIntoViewIfNeeded();
  await picture(page, 'status-rates');
});
