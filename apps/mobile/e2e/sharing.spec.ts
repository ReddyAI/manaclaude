import { formatMoney, type FinanceDataset, type Transaction } from '@manaclaude/shared';
import { expect, open, test } from './fixtures';

/**
 * Costs shared with a roommate on the real local Worker: a purchase divided
 * with someone new, the next one there divided by the app itself, what they
 * owe, then all of it taken back. The person is invented.
 */

const ROOMMATE = 'Rosa Lind';

/**
 * The last two purchases at one shop that no other test here is about: none of
 * its purchases is still pending, and the later one isn't checked yet.
 */
function lastTwo(data: FinanceDataset): { earlier: Transaction; later: Transaction } {
  const shops = new Map<string, Transaction[]>();
  const waiting = new Set(data.transactions.filter((t) => t.pending).map((t) => t.name));
  for (const t of data.transactions) {
    const plain =
      t.accountId === 'acc_card_cashback' &&
      t.kind === 'regular' &&
      t.amount < 0 &&
      !waiting.has(t.name) &&
      !t.isSplitParent &&
      !t.splitParentId &&
      !t.recurringId &&
      !/amazon|target/i.test(t.name);
    if (plain) shops.set(t.name, [...(shops.get(t.name) ?? []), t]);
  }
  for (const name of [...shops.keys()].sort()) {
    const [later, earlier] = shops.get(name)!.sort((a, b) => b.date.localeCompare(a.date));
    if (later && earlier && later.date > earlier.date && !later.reviewed) return { earlier, later };
  }
  throw new Error('No shop in the sample has two purchases like that on different days.');
}

const partsOf = (data: FinanceDataset, id: string) =>
  data.transactions.filter((t) => t.splitParentId === id);

test('a purchase and the next one there shared with someone new, then taken back', async ({
  page,
  api,
}) => {
  const before = await api.dataset();
  const { earlier, later } = lastTwo(before);

  await open(page, `/transactions/${earlier.id}`, 'transaction-detail');
  await page.getByTestId('share-transaction').click();
  await page.getByTestId('share-with-add-name').fill(ROOMMATE);
  await page.getByTestId('share-with-add-add').click();
  await page.getByTestId('share-always').click();
  await expect(page.getByTestId('share-always-note')).toContainText('1 later purchase there');
  await page.getByTestId('share-confirm').click();
  await expect(page.getByTestId('share-sheet')).toHaveCount(0);
  await expect(page.getByTestId('shared-mine')).toBeVisible();

  // The one after it is divided by the app itself.
  await expect
    .poll(async () => partsOf(await api.dataset(), later.id).length, { timeout: 15_000 })
    .toBe(2);
  const data = await api.dataset();
  const person = data.tags.find((t) => t.name === ROOMMATE)!;
  let owed = 0;
  for (const whole of [earlier, later]) {
    const parts = partsOf(data, whole.id);
    const theirs = parts.find((p) => p.tagIds.includes(person.id))!;
    const mine = parts.find((p) => p !== theirs)!;
    expect(parts).toHaveLength(2);
    expect(mine.amount + theirs.amount).toBe(whole.amount);
    expect(Math.abs(mine.amount - theirs.amount)).toBeLessThanOrEqual(1);
    // Yours stays what it was; theirs is no spending of yours.
    expect(mine).toMatchObject({ kind: 'regular', categoryId: whole.categoryId });
    expect(theirs.kind).toBe('transfer');
    // By hand it is checked already; what the app did waits for you.
    expect(mine.reviewed).toBe(whole === earlier);
    owed -= theirs.amount;
  }
  await expect.poll(async () => (await api.dataset()).settings.sharing?.rules.length).toBe(1);

  await open(page, '/shared', 'screen-shared');
  await expect(page.getByTestId('shared-total')).toContainText(formatMoney(owed, 'USD'));
  await page.getByTestId(`person-${person.id}`).click();
  await expect(page.getByTestId('screen-person')).toBeVisible();
  await expect(page.getByTestId('person-total')).toContainText(formatMoney(owed, 'USD'));
  await expect(page.getByTestId('person-history')).toContainText(earlier.name);

  for (const whole of [earlier, later]) {
    await open(page, `/transactions/${whole.id}`, 'transaction-detail');
    await page.getByTestId('share-stop').click();
    await expect.poll(async () => partsOf(await api.dataset(), whole.id).length).toBe(0);
  }

  // The rule is still there, and leaves the two you took back alone.
  await open(page, '/shared', 'screen-shared');
  await page.waitForTimeout(1_500);
  expect(partsOf(await api.dataset(), later.id)).toHaveLength(0);
  const [rule] = (await api.dataset()).settings.sharing!.rules;
  await page.getByTestId(`shared-rule-${rule!.id}`).click();
  await page.getByTestId('share-rule-stop').click();
  await expect.poll(async () => (await api.dataset()).settings.sharing?.rules.length).toBe(0);

  await open(page, `/shared/${person.id}`, 'screen-person');
  await page.getByTestId('person-edit').click();
  await page.getByTestId('person-remove').click();
  await page.getByTestId('person-remove-confirm').click();
  await expect(page.getByTestId('shared-empty')).toBeVisible();

  const after = await api.dataset();
  expect(after.tags.some((t) => t.id === person.id)).toBe(false);
  expect(after.transactions).toHaveLength(before.transactions.length);
  for (const whole of [earlier, later])
    expect(after.transactions.find((t) => t.id === whole.id)).toMatchObject({
      amount: whole.amount,
      kind: 'regular',
      categoryId: whole.categoryId,
      isSplitParent: false,
    });
});
