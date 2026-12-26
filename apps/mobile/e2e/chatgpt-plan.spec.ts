import { expect, open, test } from './fixtures';
import { startFakeChatGpt } from './harness/fakeChatGpt';

/**
 * A ChatGPT plan linked in Settings in place of a key, against the real Worker
 * and a stand-in for ChatGPT (harness/fakeChatGpt.ts). In a browser the sign-in
 * ends on a page of this computer that can't load, and its address is pasted.
 */
test('links a ChatGPT plan, asks with it and unlinks it', async ({ page, api }) => {
  const chatGpt = await startFakeChatGpt((look) => ({ say: 'Saving', steps: [look.tap('Save')] }));
  const row = (id: string) => page.getByTestId(id).last();
  try {
    await api.send('PATCH', '/v1/settings', { aiProvider: 'chatgpt_plan', aiEnabled: true });
    await open(page, '/settings/ai', 'screen-settings-ai');
    await expect(row('ai-service-openai')).toContainText('ChatGPT');
    await expect(page.getByRole('radio', { name: 'Your plan' }).last()).toBeChecked();
    await expect(page.getByRole('radio', { name: 'API key' }).last()).not.toBeChecked();
    await expect(row('ai-plan')).toContainText('Link yours');
    await row('ai-plan').click();

    const opened = page.context().waitForEvent('page');
    await row('ai-plan-sign-in').click();
    const signIn = await opened;
    const asked = signIn.waitForRequest(/^http:\/\/127\.0\.0\.1:1455\/auth\/callback\?code=/);
    await signIn.getByRole('link', { name: 'Allow' }).click();
    const last = (await asked).url();
    await signIn.close();

    await row('ai-plan-address').fill(last);
    await row('ai-plan-link').click();
    await expect(row('ai-plan-account')).toContainText(chatGpt.account);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ai-plan-sheet')).toBeHidden();
    await expect(row('ai-plan')).toContainText(chatGpt.account);

    await expect(row('ai-model')).toContainText('GPT-6.2 Sol');
    await row('ai-try').click();
    await expect(row('ai-try-result')).toContainText('and pressed the right button');
    expect(chatGpt.problems).toEqual([]);
    expect(chatGpt.looks.at(-1)!.asked).toEqual({
      model: 'gpt-6.2-sol',
      thinking: 'medium',
      key: 'e2e-invented-plan-token',
    });
    await expect.poll(async () => (await api.dataset()).settings.aiProvider).toBe('chatgpt_plan');

    await row('ai-plan').click();
    await row('ai-plan-unlink').click();
    await row('ai-plan-unlink-confirm').click();
    await expect(row('ai-plan-sign-in')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row('ai-plan')).toContainText('Link yours');
    expect(chatGpt.revoked).toEqual(['e2e-invented-plan-renewal']);
  } finally {
    await chatGpt.close();
    await api.send('PATCH', '/v1/settings', { aiProvider: 'workers_ai' });
  }
});
