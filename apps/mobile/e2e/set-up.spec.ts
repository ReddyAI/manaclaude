import { expect, open, picture, test } from './fixtures';

/** What a page says when something has to be set up first, what a form starts with, and what can be picked. */

test('the AI page says that no backend is set, and leads to where to set it', async ({ page }) => {
  // As after the app's data was cleared.
  await page.addInitScript(() => {
    localStorage.removeItem('passbook.backendUrl');
    localStorage.removeItem('passbook.apiToken');
  });
  await page.goto('/settings/ai');
  const missing = page.getByTestId('ai-no-backend').last();
  await expect(missing).toContainText("isn't connected to one on this device");
  await picture(page, 'ai-no-backend');
  // The services are there to read, and can't be picked yet.
  await expect(page.getByTestId('ai-service-anthropic').last()).toBeVisible();
  await expect(page.getByTestId('ai-key')).toHaveCount(0);
  await page.getByTestId('needs-backend-open').last().click();
  await expect(page.getByTestId('screen-settings-backend')).toBeVisible();
});

test('a form starts in dollars when the app is shown in rupees', async ({ page, api }) => {
  const { displayCurrencyMode } = (await api.dataset()).settings;
  await api.send('PATCH', '/v1/settings', { displayCurrencyMode: 'INR' });
  try {
    await open(page, '/', 'screen-dashboard');
    await expect(page.getByTestId('currency-chip').first()).toContainText('INR');
    await page.getByTestId('cash-quick-add').first().click();
    await expect(page.getByTestId('cash-amount').last()).toHaveText('$0');
    await picture(page, 'cash-in-dollars', page.getByTestId('cash-sheet').last());
  } finally {
    await api.send('PATCH', '/v1/settings', { displayCurrencyMode });
  }
});

test("the currency button leaves each account's own currency to Settings", async ({
  page,
  api,
}) => {
  const { displayCurrencyMode } = (await api.dataset()).settings;
  await api.send('PATCH', '/v1/settings', { displayCurrencyMode: 'USD' });
  try {
    await open(page, '/settings/display', 'screen-settings-display');
    await page.getByTestId('display-currency-NATIVE').last().click();
    await picture(page, 'display-currency');
    await open(page, '/', 'screen-dashboard');
    const chip = page.getByTestId('currency-chip').first();
    await expect(chip).toHaveText('Per account');
    for (const next of ['USD', 'INR', 'USD + INR', 'USD']) {
      await chip.click();
      await expect(chip).toHaveText(next);
    }
  } finally {
    await api.send('PATCH', '/v1/settings', { displayCurrencyMode });
  }
});

test("picks one of Cloudflare's free models", async ({ page, api }) => {
  // The Worker of these tests has no AI of Cloudflare's, so its answers are played here.
  const model = (id: string, name: string, note: string, thinking: string[] = []) => ({
    id: `@cf/${id}`,
    name,
    note,
    thinking,
  });
  await page.route('**/v1/ai/models?provider=workers_ai', (r) =>
    r.fulfill({
      json: {
        provider: 'workers_ai',
        usual: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        models: [
          model('openai/gpt-oss-120b', 'gpt-oss-120b', 'By OpenAI. Thinks before it answers', [
            'low',
            'medium',
            'high',
          ]),
          model(
            'google/gemma-4-26b-a4b-it',
            'Gemma 4 26B',
            'By Google. Thinks before it answers, and uses little of the free amount',
          ),
          model(
            'meta/llama-3.3-70b-instruct-fp8-fast',
            'Llama 3.3 70B',
            'By Meta. Answers without thinking first',
          ),
        ],
      },
    }),
  );
  await page.route('**/v1/ai/status', async (r) => {
    const answer = await r.fetch();
    const status = await answer.json();
    status.configured.workers_ai = true;
    await r.fulfill({ response: answer, json: status });
  });
  await api.send('PATCH', '/v1/settings', { aiProvider: 'workers_ai', aiEnabled: true });
  try {
    await open(page, '/settings/ai', 'screen-settings-ai');
    const row = page.getByTestId('ai-model').last();
    await expect(row).toContainText('Llama 3.3 70B');
    await expect(page.getByTestId('ai-thinking')).toHaveCount(0);
    await row.click();
    await expect(page.getByTestId('ai-model-@cf/openai/gpt-oss-120b')).toBeVisible();
    await picture(page, 'ai-cloudflare-models', page.getByTestId('ai-model-sheet').last());
    await page.getByTestId('ai-model-@cf/openai/gpt-oss-120b').click();
    await expect(row).toContainText('gpt-oss-120b');
    await expect(page.getByTestId('ai-thinking').last()).toContainText('Medium');
    await expect
      .poll(async () => (await api.dataset()).settings.aiChoices?.workers_ai?.model)
      .toBe('@cf/openai/gpt-oss-120b');
  } finally {
    await api.send('PATCH', '/v1/settings', { aiChoices: {} });
  }
});
