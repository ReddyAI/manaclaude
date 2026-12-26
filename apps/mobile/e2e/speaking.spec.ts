import type { Page } from '@playwright/test';
import { expect, open, test } from './fixtures';

/**
 * Speaking in place of typing. The browser's recognizer is a stand-in here,
 * and the test is the voice: what it "hears" is what `say` sends. On a phone
 * the same field uses Android's recognizer (src/features/speech/recognizer.ts,
 * with tests of its own).
 */
interface StandIn extends EventTarget {
  lang: string;
  processLocally: boolean;
}
declare global {
  interface Window {
    heard: StandIn | null;
    pack: 'available' | 'downloadable';
    askedOffline: boolean;
  }
}

async function giveVoice(page: Page, pack: Window['pack'] = 'available'): Promise<void> {
  await page.addInitScript((has) => {
    window.heard = null;
    window.pack = has;
    window.askedOffline = true;
    class Recognition extends EventTarget {
      static available = async (what: { processLocally?: boolean }) => {
        window.askedOffline &&= what.processLocally === true;
        return window.pack;
      };
      static install = async () => {
        window.pack = 'available';
        return true;
      };
      private local = false;
      get processLocally() {
        return this.local;
      }
      set processLocally(value: boolean) {
        this.local = value;
      }
      start() {
        window.heard = this as unknown as StandIn;
        this.dispatchEvent(new Event('start'));
      }
      /** A real one takes a moment too, for the last words. */
      stop() {
        setTimeout(() => this.abort(), 300);
      }
      abort() {
        window.heard = null;
        this.dispatchEvent(new Event('end'));
      }
    }
    Object.assign(window, { SpeechRecognition: Recognition });
  }, pack);
}

/** Says something: each part replaces nothing before it, as Chrome gives them. */
const say = (page: Page, ...parts: string[]) =>
  page.evaluate((all) => {
    const results = all.map((transcript) => [{ transcript }]);
    window.heard!.dispatchEvent(Object.assign(new Event('result'), { results }));
  }, parts);
const LONG = 'and note that it was the first one after the long walk we took along the lake';
const listening = (page: Page) => page.evaluate(() => window.heard !== null);

test('writes down what you say, and does it only when you press the button', async ({
  page,
  api,
}) => {
  await giveVoice(page);
  await open(page, '/', 'screen-dashboard');
  await page.getByTestId('ask-entry').first().click();
  const box = page.getByTestId('assistant-text');
  const mic = page.getByTestId('assistant-text-mic');
  await mic.click();
  await expect(box).toHaveAttribute('placeholder', 'Listening...');
  expect(await page.evaluate(() => window.heard!.processLocally && window.askedOffline)).toBe(true);

  await say(page, 'add twelve thirty');
  await expect(box).toHaveValue('add twelve thirty');
  await say(page, 'Add $12.34 at E2E Voice Bar', ' for coffee yesterday.');
  await expect(box).toHaveValue('Add $12.34 at E2E Voice Bar for coffee yesterday.');
  // All of a long sentence can be read before it is sent.
  await say(page, 'Add $12.34 at E2E Voice Bar for coffee yesterday,', LONG);
  await expect(box).toHaveValue(new RegExp(`${LONG}$`));
  expect(await box.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  await mic.click();
  // The button changes at once, and the last words still get their moment.
  await expect(mic).toHaveAttribute('aria-label', 'Speak instead of typing');
  await expect.poll(() => listening(page)).toBe(false);
  await expect(page.getByTestId('assistant-layer')).toHaveCount(0);

  // The answer to what it asks can be said as well.
  await box.fill('Add an expense at E2E Voice Bar for coffee');
  await page.getByTestId('assistant-tell').click();
  await expect(page.getByTestId('assistant-asking').last()).toBeVisible({ timeout: 40_000 });
  await page.getByTestId('assistant-answer-mic').click();
  await say(page, 'Four dollars.');
  await expect(page.getByTestId('assistant-answer')).toHaveValue('Four dollars.');
  // Sent while it still listens.
  await page.getByTestId('assistant-send').click();
  expect(await listening(page)).toBe(false);
  await expect(page.getByTestId('assistant-done').last()).toBeVisible({ timeout: 40_000 });
  const made = (await api.dataset()).transactions.filter((t) => t.name === 'E2E Voice Bar');
  expect(made.map((t) => [t.amount, t.currency, t.categoryId])).toEqual([
    [-400, 'USD', 'cat_coffee'],
  ]);
});

test('listens on Ask after what was typed, once the browser has its offline pack', async ({
  page,
}) => {
  await giveVoice(page, 'downloadable');
  await open(page, '/ask', 'screen-ask');
  const box = page.getByTestId('ask-question');
  const mic = page.getByTestId('ask-question-mic');
  await box.fill('How much did I spend');
  await mic.click();
  const note = page.getByTestId('ask-question-note');
  await expect(note).toContainText('offline pack for English');
  expect(await listening(page)).toBe(false);
  await page.getByTestId('ask-question-get-pack').click();
  await expect(note).toContainText('The offline pack is here');

  await mic.click();
  await expect(note).toHaveCount(0);
  await say(page, 'on groceries in October?');
  await expect(box).toHaveValue('How much did I spend on groceries in October?');
  // Typing takes over.
  await box.press('End');
  await box.pressSequentially(' Thanks');
  expect(await listening(page)).toBe(false);
  await expect(box).toHaveValue('How much did I spend on groceries in October? Thanks');
});

test('has no microphone where the browser would send your voice to a server', async ({ page }) => {
  await page.addInitScript(() => {
    class Online extends EventTarget {}
    Object.assign(window, { SpeechRecognition: Online, webkitSpeechRecognition: Online });
  });
  await open(page, '/ask', 'screen-ask');
  await expect(page.getByTestId('ask-question')).toBeVisible();
  await expect(page.getByTestId('ask-question-mic')).toHaveCount(0);
});
