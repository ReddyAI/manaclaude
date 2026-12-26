import type { FinanceDataset, MoneyBack } from '@manaclaude/shared';
import { expect, open, picture, test } from './fixtures';

/**
 * What a purchase really cost and what the app asks about, on the real local
 * Worker: a refund tied to its purchase, a card's cash back rates, and the
 * review list with why each entry is in it. Everything is put back at the end.
 */
test.describe.configure({ mode: 'serial' });

const CARD = 'acc_card_cashback';
type WithMoneyBack = FinanceDataset & { moneyBack: MoneyBack[] };

test('a refund is tied to its purchase, which then says what it cost', async ({ page, api }) => {
  const before = await api.dataset();
  const refund = before.transactions.find(
    (t) => t.amount > 0 && t.accountId === CARD && /refund/i.test(t.name) && !t.transferLinkId,
  )!;
  await open(page, `/transactions/${refund.id}`, 'transaction-detail');
  await page.getByTestId('money-back-for').click();
  const sheet = page.getByTestId('money-back-sheet');
  await expect(sheet).toBeVisible();
  const likely = sheet.getByTestId(/^money-back-purchase-/).first();
  await expect(likely).toBeVisible();
  await picture(page, 'money-back-pick', sheet);
  const id = (await likely.getAttribute('data-testid'))!.replace('money-back-purchase-', '');
  const put = page.waitForResponse((r) =>
    r.url().endsWith(`/v1/transactions/${refund.id}/money-back`),
  );
  await likely.click();
  expect((await put).status()).toBe(200);
  await expect(sheet).toHaveCount(0);

  // The Worker may have found the sample's other refund by itself by now.
  const linked = ((await api.dataset()) as WithMoneyBack).moneyBack;
  expect(linked.filter((m) => m.creditId === refund.id)).toMatchObject([
    { purchaseId: id, status: 'confirmed' },
  ]);
  await expect(page.getByText('Came back for')).toBeVisible();
  await page.getByTestId(`money-back-purchase-${id}`).click();
  await expect(page.getByTestId('real-cost')).toContainText('It cost you $');
  await picture(page, 'real-cost', page.getByTestId('transaction-detail'));

  await page.getByTestId(`money-back-${refund.id}`).click();
  const gone = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/v1/transactions/${refund.id}/money-back`) &&
      r.request().method() === 'DELETE',
  );
  await page.getByTestId('money-back-undo').click();
  expect((await gone).status()).toBe(200);
  await expect(page.getByTestId('money-back')).toHaveCount(0);
});

test("a card's cash back is typed in on its page", async ({ page, api }) => {
  await open(page, `/accounts/${CARD}`, 'screen-account');
  await page.getByTestId('cash-back-rates').click();
  await page.getByTestId('rate-add').click();
  await page.getByTestId('category-cat_groceries').click();
  await expect(page.getByTestId('category-picker')).toHaveCount(0);
  await page.getByTestId('rate-percent-cat_groceries').fill('3');
  await page.getByTestId('rate-limit-cat_groceries').fill('6000');
  await page.getByTestId('rate-rest').fill('1');
  await picture(page, 'cash-back-rates', page.getByTestId('cash-back-sheet'));
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/v1/settings') && r.request().method() === 'PATCH',
  );
  await page.getByTestId('cash-back-save').click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText('3% Groceries, 1% the rest')).toBeVisible();
  await expect(page.getByTestId('cash-back-gathered')).toContainText('About $');
  await page.getByTestId('cash-back-section').scrollIntoViewIfNeeded();
  await picture(page, 'card-cash-back', page.getByTestId('cash-back-section'));
  await api.send('PATCH', '/v1/settings', { cardRewards: {} });
});

test('the review list says why, and the setting decides what is in it', async ({ page, api }) => {
  await open(page, '/transactions/review', 'screen-review');
  const why = page.getByTestId(/^review-check-.*-why$/).first();
  await expect(why).toBeVisible();
  await picture(page, 'review-why', page.getByTestId('screen-review'));
  const count = async () =>
    Number(/\d+/.exec((await page.getByTestId('review-mark-all').textContent()) ?? '')?.[0]);
  const unclear = await count();

  await page.getByTestId('review-settings').click();
  await expect(page.getByTestId('screen-settings-review')).toBeVisible();
  await picture(page, 'what-to-ask', page.getByTestId('screen-settings-review'));
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/v1/settings') && r.request().method() === 'PATCH',
  );
  await page.getByTestId('ask-about-everything').click();
  expect((await saved).status()).toBe(200);
  await open(page, '/transactions/review', 'screen-review');
  expect(await count()).toBeGreaterThan(unclear);

  await api.send('PATCH', '/v1/settings', { askAbout: 'unclear' });
  await open(page, '/settings/review', 'screen-settings-review');
  await page.getByTestId('ask-about-filed').click();
  await expect(page.getByText('Filed by the app').first()).toBeVisible();
});
