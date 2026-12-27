import path from 'node:path';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import type { FinanceDataset } from '@manaclaude/shared';
import { auditPage } from './harness/audit';

export interface E2eOptions {
  /** Port of the local Worker this project (screen width) uses. */
  backendPort: number;
}

export interface Backend {
  url: string;
  token: string;
}

export interface WorkerApi {
  get<T>(route: string): Promise<T>;
  send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', route: string, body?: unknown): Promise<T>;
  dataset(): Promise<FinanceDataset>;
}

interface WorkerFixtures extends E2eOptions {
  backend: Backend;
}

interface Fixtures {
  api: WorkerApi;
  /** Page errors, console errors and failed requests seen during the test. Checked after it. */
  errors: string[];
}

/**
 * The browser's own line for a failed request. Failed requests are reported
 * separately with their method and path (below), so this line is skipped.
 */
const EXPECTED_CONSOLE = [/^Failed to load resource: the server responded with a status of/];

/**
 * Failed requests the app makes on purpose: none. (The import flow used to
 * ask whether the Worker had the manual-account route by sending an empty
 * body; every Worker has it now, so it no longer asks.)
 */
const EXPECTED_FAILURES: string[] = [];

export const test = base.extend<Fixtures, WorkerFixtures>({
  backendPort: [8791, { option: true, scope: 'worker' }],

  // Asked for once in a test process. The setup starts it over for a process that comes later.
  backend: [
    async ({ backendPort }, provide) => {
      const token = process.env.E2E_TOKEN;
      const ready = process.env.E2E_WORKER_URL;
      if (!token || !ready) throw new Error('Run these through playwright.config.ts');
      const res = await fetch(`${ready}${backendPort}`, { method: 'POST' });
      if (!res.ok) throw new Error(`The local Worker did not start over: ${await res.text()}`);
      await provide({ url: `http://127.0.0.1:${backendPort}`, token });
    },
    { scope: 'worker', timeout: 240_000 },
  ],

  api: async ({ backend, request }, provide) => {
    const headers = { authorization: `Bearer ${backend.token}` };
    const read = async <T>(res: Awaited<ReturnType<typeof request.get>>, what: string) => {
      if (!res.ok()) throw new Error(`${what} answered ${res.status()}: ${await res.text()}`);
      return (await res.json()) as T;
    };
    const api: WorkerApi = {
      get: async (route) => read(await request.get(`${backend.url}${route}`, { headers }), route),
      send: async (method, route, body) =>
        read(
          await request.fetch(`${backend.url}${route}`, {
            method,
            headers: { ...headers, 'content-type': 'application/json' },
            data: body === undefined ? undefined : JSON.stringify(body),
          }),
          `${method} ${route}`,
        ),
      dataset: () => api.get<FinanceDataset>('/v1/dataset'),
    };
    await provide(api);
  },

  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  errors: async ({}, provide) => {
    await provide([]);
  },

  page: async ({ page, backend, errors }, provide) => {
    await page.addInitScript(
      ({ url, token }) => {
        // Only the first load of a test sets these, so a test can change them.
        if (sessionStorage.getItem('e2e.ready')) return;
        sessionStorage.setItem('e2e.ready', '1');
        localStorage.setItem('passbook.backendUrl', url);
        localStorage.setItem('passbook.apiToken', token);
        // The first-run survey would cover the screen; answer it as skipped.
        if (!localStorage.getItem('mana.settings.v1'))
          localStorage.setItem('mana.settings.v1', JSON.stringify({ welcomeSurveyDone: true }));
      },
      { url: backend.url, token: backend.token },
    );
    // React names only a number for an error it recovered from; what went wrong is its cause.
    await page.addInitScript(() =>
      window.addEventListener('error', (e) => {
        const cause = (e.error as Error | null)?.cause;
        if (cause) console.error(`cause: ${cause instanceof Error ? cause.stack : String(cause)}`);
      }),
    );
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('response', (r) => {
      if (r.status() < 400) return;
      const { pathname } = new URL(r.url());
      const line = `${r.request().method()} ${pathname} answered ${r.status()}`;
      if (!EXPECTED_FAILURES.includes(line)) errors.push(line);
    });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (EXPECTED_CONSOLE.some((re) => re.test(text))) return;
      errors.push(`console: ${text}`);
    });
    const slower = Number(process.env.E2E_SLOW ?? 1);
    if (slower > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slower });
    }
    await provide(page);
    expect(errors, 'no page errors, console errors or failed requests').toEqual([]);
  },
});

export { expect };

/**
 * Opens a route and waits until its screen is shown with the Worker's data
 * (the app shows invented sample data until GET /v1/dataset answers).
 */
export async function open(page: Page, route: string, screenTestId: string): Promise<void> {
  const loaded = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/v1/dataset' && r.request().method() === 'GET',
  );
  await page.goto(route);
  const res = await loaded;
  expect(res.status(), 'GET /v1/dataset').toBe(200);
  await expect(page.getByTestId(screenTestId).first()).toBeVisible();
  // Let the store take the answer before the test reads the screen.
  await page.waitForTimeout(300);
}

/** A sheet slides or fades in first. */
async function standsStill(part: Locator): Promise<void> {
  let last: Buffer | null = null;
  await expect
    .poll(
      async () => {
        const now = await part.page().screenshot();
        const same = last?.equals(now) ?? false;
        last = now;
        return same;
      },
      { intervals: [200] },
    )
    .toBe(true);
}

/**
 * Looks at a new screen, or at one part of it: every text can be read, and
 * nothing is cut off, covered or without a name. When E2E_PICTURES_DIR names a
 * folder, a picture of the window goes there as well.
 */
export async function picture(page: Page, name: string, part?: Locator): Promise<void> {
  if (part) await standsStill(part);
  const width = page.viewportSize()?.width ?? 0;
  const dir = process.env.E2E_PICTURES_DIR;
  if (dir) await page.screenshot({ path: path.join(dir, `${name}-${width}.png`) });
  expect(await auditPage(page, part), `${name} at ${width} px`).toEqual([]);
}

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 600;

/**
 * Picks a date in a date field: opens its calendar, goes to the year and the
 * month, and taps the day.
 */
export async function pickDate(page: Page, testId: string, date: string): Promise<void> {
  const at = (part: string) => page.getByTestId(`${testId}-${part}`);
  await page.getByTestId(testId).click();
  await at('months').click();
  for (;;) {
    const year = (await at('months').innerText()).trim();
    if (year === date.slice(0, 4)) break;
    await at(year < date.slice(0, 4) ? 'next' : 'prev').click();
  }
  await at(`month-${date.slice(0, 7)}`).click();
  await at(`day-${date}`).click();
  // The calendar slides away before the next step taps what is under it.
  await expect(at('calendar')).toHaveCount(0);
}
