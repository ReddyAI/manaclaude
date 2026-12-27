import { readFileSync } from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { expect, open, picture, test, type Backend } from './fixtures';
import { authenticator } from './harness/authenticator';

/**
 * Two-step sign-in, all the way through on the real Worker: it is turned on in
 * one browser, a second one and an AI assistant connect with a code, the second
 * one is signed out, and it is turned off again.
 */
test.setTimeout(180_000);

/** Another browser that somebody typed the address and the API token into. */
async function otherBrowser(browser: Browser, page: Page, backend: Backend): Promise<Page> {
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    baseURL: new URL(page.url()).origin,
  });
  await context.addInitScript(({ url, token }) => {
    if (localStorage.getItem('passbook.backendUrl')) return;
    localStorage.setItem('passbook.backendUrl', url);
    localStorage.setItem('passbook.apiToken', token);
    localStorage.setItem('mana.settings.v1', JSON.stringify({ welcomeSurveyDone: true }));
  }, backend);
  return context.newPage();
}

const deviceToken = (page: Page) =>
  page.evaluate(() => localStorage.getItem('passbook.deviceToken'));

test('a code for every new device, from turning it on to turning it off', async ({
  page,
  browser,
  backend,
  api,
  errors,
}) => {
  const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });

  await open(page, '/settings/two-step', 'screen-settings-two-step');
  const turn = page.getByTestId('switch-two-step');
  await expect(turn).not.toBeChecked();
  await picture(page, 'two-step-off');

  // -- turning it on
  await turn.click();
  const sheet = page.getByTestId('two-step-sheet');
  await expect(sheet.getByTestId('two-step-qr')).toBeVisible();
  const key = (await sheet.getByTestId('two-step-key').getAttribute('aria-label'))!;
  const [scanned] = await readBarcodes(
    new Uint8Array(await sheet.getByTestId('two-step-qr').screenshot()),
    { tryHarder: true },
  );
  expect(scanned?.text).toBe(`otpauth://totp/Passbook:owner?secret=${key}&issuer=Passbook`);
  await picture(page, 'two-step-setup', sheet);
  const nextCode = authenticator(key);
  await sheet.getByTestId('two-step-code').fill('000000');
  await sheet.getByTestId('two-step-go').click();
  await expect(sheet.getByText(/^That code isn't right\./)).toBeVisible();
  await sheet.getByTestId('two-step-code').fill(await nextCode());
  await sheet.getByTestId('two-step-go').click();
  await expect(sheet.getByTestId('two-step-codes')).toBeVisible();
  await picture(page, 'two-step-backup-codes', sheet);
  const backup = (await sheet.getByTestId('two-step-codes').getAttribute('aria-label'))!.split(
    ', ',
  );
  expect(backup).toHaveLength(10);
  await sheet.getByTestId('two-step-codes-kept').click();
  await expect(turn).toBeChecked();
  await expect(page.getByTestId('two-step-devices').getByText(/^This one/)).toBeVisible();
  expect(await deviceToken(page)).toMatch(/^pbd_/);

  // -- a second browser has the address and the token, and that is not enough
  const other = await otherBrowser(browser, page, backend);
  await other.goto('/');
  await other.getByTestId('backend-needs-code').click();
  await expect(other.getByTestId('two-step-code')).toBeVisible();
  await expect(other.getByTestId('backend-error')).toHaveCount(0);
  await picture(other, 'two-step-connect');
  await other.getByTestId('two-step-other-code').click();
  await other.getByTestId('two-step-code').fill(backup[0]!.toLowerCase());
  const loaded = other.waitForResponse(
    (r) => new URL(r.url()).pathname === '/v1/dataset' && r.status() === 200,
  );
  await other.getByTestId('backend-save').click();
  await loaded;
  await expect(other.getByTestId('two-step-code')).toHaveCount(0);
  await expect(other.getByTestId('backend-error')).toHaveCount(0);

  // -- an AI assistant is asked for the owner password and a code
  const registered = await page.request.post(`${backend.url}/register`, {
    data: {
      client_name: 'Invented assistant',
      redirect_uris: ['https://assistant.example.test/callback'],
      token_endpoint_auth_method: 'none',
    },
  });
  const { client_id } = (await registered.json()) as { client_id: string };
  const consent = await browser.newPage({ viewport: page.viewportSize() });
  await consent.goto(
    `${backend.url}/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: 'https://assistant.example.test/callback',
      scope: 'read',
      state: 'invented',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
    }).toString()}`,
  );
  await consent.getByLabel('Owner password').fill('e2e-invented-owner-password');
  await consent.getByLabel(/^Code from your authenticator app/).fill('000000');
  await consent.getByRole('button', { name: 'Allow' }).click();
  await expect(consent.getByText(/^That code isn't right\./)).toBeVisible();
  await picture(consent, 'two-step-owner-page');
  await consent.getByLabel('Owner password').fill('e2e-invented-owner-password');
  await consent.getByLabel(/^Code from your authenticator app/).fill(await nextCode());
  // Nobody lives at the assistant's made-up address, so the way back there is what counts.
  const allowed = consent.waitForResponse((r) => r.request().method() === 'POST');
  await consent.getByRole('button', { name: 'Allow' }).click();
  const back = await allowed;
  expect(back.status()).toBe(302);
  expect(await back.headerValue('location')).toMatch(
    /^https:\/\/assistant\.example\.test\/callback\?code=/,
  );
  await consent.close();

  // -- the second browser is signed out from the first
  await open(page, '/settings/two-step', 'screen-settings-two-step');
  await expect(page.getByTestId('two-step-codes-left')).toHaveText(/^9 of 10 left/);
  await picture(page, 'two-step-on');
  await page.getByRole('button', { name: /^Sign out / }).click();
  await expect(sheet.getByTestId('two-step-sign-out')).toBeVisible();
  await picture(page, 'two-step-sign-out', sheet);
  await sheet.getByTestId('two-step-sign-out').click();
  await expect(page.getByRole('button', { name: /^Sign out / })).toHaveCount(0);
  await other.goto('/');
  await expect(other.getByTestId('backend-needs-code')).toBeVisible();
  expect(await deviceToken(other)).toBeNull();
  // Its copy of the data went with it.
  expect(await other.evaluate(() => localStorage.getItem('passbook.dataset.v1'))).toBeNull();
  await other.context().close();

  // -- turning it off
  await turn.click();
  await picture(page, 'two-step-turn-off', sheet);
  await sheet.getByTestId('two-step-code').fill(await nextCode());
  await sheet.getByTestId('two-step-go').click();
  await expect(turn).not.toBeChecked();
  expect(await deviceToken(page)).toBeNull();
  // The API token alone does again.
  expect((await api.dataset()).accounts.length).toBeGreaterThan(0);

  // The one wrong code typed here on purpose is the only thing that failed.
  expect(errors.splice(0)).toEqual(['POST /v1/two-step/on answered 403']);
});
