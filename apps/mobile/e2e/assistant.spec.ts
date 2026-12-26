import type { Page } from '@playwright/test';
import type { Transaction } from '@manaclaude/shared';
import { expect, open, picture, test, type WorkerApi } from './fixtures';
import { openPage, startFakeAi } from './harness/fakeAi';
import { AI_PORT } from './harness/worker';

/**
 * The assistant that works the app itself, against the real Worker: what it
 * presses is the real app, and what it saved is read back from the Worker.
 * The AI is a stand-in that answers what a model would (harness/fakeAi.ts).
 */
test.describe.configure({ mode: 'serial' });

async function tell(page: Page, words: string): Promise<void> {
  await page.getByTestId('ask-entry').first().click();
  await page.getByTestId('assistant-text').fill(words);
  await page.getByTestId('assistant-tell').click();
}

/** Waits until it is done, asks, or hands a button over. Fails at once if it gave up. */
async function reaches(page: Page, phase: 'done' | 'told' | 'asking' | 'yours'): Promise<void> {
  const there = page.getByTestId(`assistant-${phase}`).last();
  const gaveUp = page.getByTestId('assistant-stuck').last();
  await expect(there.or(gaveUp).first()).toBeVisible({ timeout: 40_000 });
  if (await gaveUp.isVisible())
    throw new Error(await page.getByTestId('assistant-line').last().innerText());
  // The closing message goes by itself. Touched, it stays.
  if (phase === 'done' || phase === 'told') await line(page).click();
}

const line = (page: Page) => page.getByTestId('assistant-line').last();

/** What the Worker has saved at a shop. */
const savedAt = async (api: WorkerApi, shop: string): Promise<Transaction[]> =>
  (await api.dataset()).transactions.filter((t) => t.name === shop);

/** Has the Worker ask the stand-in on this computer instead of a real service. */
const useStandIn = (api: WorkerApi) =>
  api.send('PATCH', '/v1/settings', { aiProvider: 'openai_compatible', aiEnabled: true });

test('adds cash, and leaves the new entry open for review', async ({ page, api }) => {
  await open(page, '/', 'screen-dashboard');
  await tell(page, 'Add $12.34 at E2E Bean Bar for coffee yesterday at 3pm');
  await reaches(page, 'done');

  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const made = await savedAt(api, 'E2E Bean Bar');
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({
    amount: -1234,
    currency: 'USD',
    date: day,
    categoryId: 'cat_coffee',
  });

  await picture(page, 'assistant-added', page.getByTestId('assistant-done').last());
  await page.getByTestId('assistant-close').last().click();
  await expect(page.getByTestId('assistant-layer')).toHaveCount(0);
  const sheet = page.getByTestId('transaction-detail');
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('E2E Bean Bar');
});

test('asks for what is missing before it saves', async ({ page, api }) => {
  await open(page, '/', 'screen-dashboard');
  await tell(page, 'Add an expense at E2E Tea Stall for coffee');
  await reaches(page, 'asking');
  expect(await savedAt(api, 'E2E Tea Stall')).toHaveLength(0);

  await page.getByTestId('assistant-answer').fill('4 dollars');
  await page.getByTestId('assistant-send').click();
  await reaches(page, 'done');
  const made = await savedAt(api, 'E2E Tea Stall');
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ amount: -400, currency: 'USD' });
});

test('sets a budget through the AI, reading the form back before it saves', async ({
  page,
  api,
}) => {
  await useStandIn(api);
  const ai = await startFakeAi((look, turn) => {
    if (turn === 1) return { say: 'Opening Budget', steps: [openPage('budgets')] };
    const amount = look.line(/Budget for the month/);
    if (!amount && turn === 2)
      return { say: 'Opening Restaurants', steps: [look.tap(/Restaurants/)] };
    if (!amount && turn === 3) return { say: 'Changing its budget', steps: [look.tap(/Edit/)] };
    if (!amount) return { status: 'done', say: 'Restaurants has $300 now.' };
    if (!amount.includes('300'))
      return {
        say: 'Typing 300 and saving',
        steps: [look.type(/Budget for the month/, '300'), look.tap('Save')],
      };
    return { say: 'Saving', steps: [look.tap('Save')] };
  });
  try {
    await open(page, '/', 'screen-dashboard');
    await tell(page, 'Set my restaurants budget to 300 dollars');
    await reaches(page, 'done');
    expect(ai.problems).toEqual([]);
    await expect(line(page)).toContainText('$300');
    // It asked to type and save in one go; the save waited for a look at what was typed.
    const read = ai.looks.filter((l) => l.line(/Budget for the month/)?.includes('300'));
    expect(read).toHaveLength(1);

    const month = new Date().toISOString().slice(0, 7);
    const budget = (await api.dataset()).budgets.find(
      (b) => b.categoryId === 'cat_dining' && b.month === month,
    );
    expect(budget).toMatchObject({ amount: 30_000, currency: 'USD' });
  } finally {
    await ai.close();
  }
});

test('leaves a delete to you', async ({ page, api }) => {
  await useStandIn(api);
  const saved = async () => (await savedAt(api, 'E2E Bean Bar')).length;
  expect(await saved()).toBe(1);
  const ai = await startFakeAi((look, turn) => {
    if (turn === 1) return { say: 'Opening Transactions', steps: [openPage('transactions')] };
    if (turn === 2)
      return { say: 'Looking for it', steps: [look.type('Search transactions', 'E2E Bean Bar')] };
    if (turn === 3) return { say: 'Opening it', steps: [look.tap(/^\[\d+\] .*E2E Bean Bar \|/)] };
    if (turn === 4) return { say: 'Going to Delete', steps: [look.tap(/Delete/)] };
    return { status: 'done', say: 'You kept it.' };
  });
  try {
    await open(page, '/', 'screen-dashboard');
    await tell(page, 'Delete the coffee at E2E Bean Bar');
    await reaches(page, 'yours');
    await expect(line(page)).toContainText('yours to press');
    expect(ai.problems).toEqual([]);
    expect(await saved()).toBe(1);

    // Going on without pressing it leaves the entry alone.
    await page.getByTestId('assistant-continue').last().click();
    await reaches(page, 'told');
    await expect(line(page)).toHaveText('You kept it. Nothing was saved.');
    expect(await saved()).toBe(1);
  } finally {
    await ai.close();
  }
});

test('does not take the word of an AI that saved nothing', async ({ page, api }) => {
  await useStandIn(api);
  const before = (await api.dataset()).budgets;
  const ai = await startFakeAi((_look, turn) =>
    turn === 1
      ? { say: 'Opening Budget', steps: [openPage('budgets')] }
      : { status: 'done', say: 'Added. Coffee has $70 now.' },
  );
  try {
    await open(page, '/', 'screen-dashboard');
    await tell(page, 'Set my coffee budget to 70 dollars');
    await expect(page.getByTestId('assistant-stuck').last()).toBeVisible({ timeout: 40_000 });
    await expect(line(page)).toHaveText(
      'Nothing was saved. The AI said: "Added. Coffee has $70 now."',
    );
    await line(page).click();
    await picture(page, 'assistant-nothing-saved', page.getByTestId('assistant-stuck').last());
    // It was told, and asked once more.
    expect(ai.looks).toHaveLength(3);
    expect(ai.looks.at(-1)!.prompt).toContain('nothing was saved');
    expect((await api.dataset()).budgets).toEqual(before);
  } finally {
    await ai.close();
  }
});

test('makes the cash account that is missing, and goes on', async ({ page, api }) => {
  const wallets = async () =>
    (await api.dataset()).accounts.filter((a) => a.type === 'cash' && a.currency === 'EUR');
  expect(await wallets()).toEqual([]);
  await open(page, '/', 'screen-dashboard');
  // The way a phone writes down "add".
  await tell(page, 'At 12 euros at E2E Crepe Cart for lunch');
  await reaches(page, 'asking');
  await expect(line(page)).toContainText("You don't have a EUR cash account yet.");
  await picture(page, 'assistant-no-cash-account', page.getByTestId('assistant-asking').last());
  await page.getByTestId('assistant-answer').fill('50 euros');
  await page.getByTestId('assistant-send').click();
  await reaches(page, 'done');
  await expect(line(page)).toContainText('I made the cash account "Wallet"');
  await picture(page, 'assistant-made-cash-account', page.getByTestId('assistant-done').last());
  const [wallet, ...more] = await wallets();
  expect(more).toEqual([]);
  expect(wallet).toMatchObject({ balance: 3_800, isDefaultCash: true });
  expect(await savedAt(api, 'E2E Crepe Cart')).toMatchObject([
    { amount: -1_200, currency: 'EUR', accountId: wallet!.id, categoryId: 'cat_dining' },
  ]);

  // The tests after this one know nothing of it.
  const [entry] = await savedAt(api, 'E2E Crepe Cart');
  await api.send('DELETE', `/v1/transactions/${entry!.id}`);
  const route = `/v1/accounts/${wallet!.id}`;
  const { previewToken } = await api.get<{ previewToken: string }>(`${route}/deletion-preview`);
  await api.send('DELETE', route, { previewToken });
});

test('the closing message goes by itself', async ({ page }) => {
  await open(page, '/', 'screen-dashboard');
  await tell(page, 'Add $5 for coffee with my credit card');
  await expect(page.getByTestId('assistant-asking').last()).toBeVisible();
  await page.getByText("Don't add it").last().click();
  await expect(page.getByTestId('assistant-told').last()).toBeVisible();
  await expect(line(page)).toHaveText('Nothing was added.');
  await picture(page, 'assistant-nothing-added', page.getByTestId('assistant-told').last());
  // Five seconds, and the time to fade.
  await page.waitForTimeout(4_000);
  await expect(page.getByTestId('assistant-told').last()).toBeVisible();
  await expect(page.getByTestId('assistant-layer')).toHaveCount(0, { timeout: 5_000 });
});

test('looks up what a question needs, answers it, and opens what it found', async ({
  page,
  api,
}) => {
  await useStandIn(api);
  const ai = await startFakeAi(
    () => ({}),
    ({ facts, found }) => {
      // Single purchases are not in what every question starts with.
      expect(facts).not.toContain('E2E Bean Bar');
      if (found.length === 0) return { look: [{ kind: 'transactions', text: 'bean bar' }] };
      return `Your last coffee there: ${/\$[\d.]+/.exec(found[0]!)![0]}.`;
    },
  );
  try {
    await open(page, '/', 'screen-dashboard');
    await page.getByTestId('ask-entry').first().click();
    await page.getByTestId('assistant-text').fill('What did I pay at the bean bar?');
    await page.getByTestId('assistant-ask').click();
    await expect(page.getByTestId('ask-answer-1')).toHaveText('Your last coffee there: $12.34.');
    await page.getByTestId('ask-looked').click();
    await expect(page.getByTestId('screen-transaction-list')).toBeVisible();
    await expect(page.getByText('E2E Bean Bar').last()).toBeVisible();
  } finally {
    await ai.close();
  }
});

test('uses the key, the model and the thinking picked in Settings', async ({ page, api }) => {
  await useStandIn(api);
  const ai = await startFakeAi(
    (look) => ({ say: 'Saving', steps: [look.tap('Save')] }),
    () => 'You spent $412.35.',
  );
  const row = (id: string) => page.getByTestId(id).last();
  try {
    await open(page, '/settings/ai', 'screen-settings-ai');
    await expect(row('ai-key')).toContainText('Set on your backend');
    await row('ai-key').click();
    await row('ai-key-address').fill(`http://127.0.0.1:${AI_PORT}/`);
    await row('ai-key-value').fill('e2e-invented-ai-key-0002');
    await row('ai-key-save').click();
    await expect(page.getByTestId('ai-key-sheet')).toBeHidden();
    await expect(row('ai-key')).toContainText('Saved');

    await row('ai-model').click();
    await row('ai-model-demo-large').click();
    await expect(row('ai-model')).toContainText('demo-large');
    await row('ai-thinking').click();
    await row('ai-thinking-max').click();
    await expect(row('ai-thinking')).toContainText('Max');
    await row('ai-try').click();
    await expect(row('ai-try-result')).toContainText(
      'demo-large answers questions and can press buttons.',
    );
    await picture(page, 'ai-try');
    expect(ai.problems).toEqual([]);
    expect(ai.looks.at(-1)!.asked).toEqual({
      model: 'demo-large',
      thinking: 'max',
      key: 'e2e-invented-ai-key-0002',
    });
    await expect
      .poll(async () => (await api.dataset()).settings.aiChoices)
      .toEqual({ openai_compatible: { model: 'demo-large', thinking: 'max' } });

    // Without it, the key the backend was released with is used again.
    await row('ai-key').click();
    await row('ai-key-remove').click();
    await row('ai-key-remove-confirm').click();
    await expect(row('ai-key')).toContainText('Set on your backend');
  } finally {
    await ai.close();
    await api.send('PATCH', '/v1/settings', { aiChoices: {} });
  }
});

test('there is one set of tabs after a page is opened right after launch', async ({ page }) => {
  await open(page, '/', 'screen-dashboard');
  await tell(page, 'open rules');
  await expect(page.getByTestId('screen-rules')).toBeVisible();
  // Longer than the other tabs wait before they are built.
  await page.waitForTimeout(2500);
  await expect(page.getByTestId('screen-dashboard')).toHaveCount(1);
});
