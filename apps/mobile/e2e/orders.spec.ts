import type https from 'node:https';
import {
  looksLikeShop,
  type Order,
  type OrdersResponse,
  type OrderSource,
  type Transaction,
} from '@manaclaude/shared';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { FakeAmazon } from '../../../extensions/orders/test/fakes/amazon';
import { FakeTarget } from '../../../extensions/orders/test/fakes/target';
import { expect, open, test, type WorkerApi } from './fixtures';
import { buildExtension, shopArgs, startShops } from './harness/fakeShops';

/**
 * Amazon and Target orders, from the shop to the split charge: a code made in
 * the app, the Chrome extension in a real Chromium, made-up shops behind the
 * shops' own addresses, and the local Worker. In order: each test goes on from
 * the one before. Extensions are for a computer, so only the wide screen runs it.
 */
const EXTENSION_ID = 'lgjcabeffbdmcngpoadcaakoodbccaha';
const PORT = Number(process.env.E2E_PORT_BASE ?? 8790) + 4;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.use({ actionTimeout: 15_000 });

let context: BrowserContext | undefined;
let server: https.Server | undefined;
let popup: Page;
const amazon = new FakeAmazon([]);
const target = new FakeTarget([], []);

/** Charges of the sample data the made-up orders are for. */
let lamp: Transaction;
let parts: [Transaction, Transaction];
let store: Transaction;
const LAMP_ORDER = '112-0000001-0000001';
const PARTS_ORDER = '112-0000002-0000002';

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take an object pattern.
test.beforeAll(async ({}, info) => {
  test.skip((info.project.use.viewport?.width ?? 0) < 600, 'Chrome extensions are for a computer.');
  const dir = process.env.E2E_RUN_DIR!;
  const extension = buildExtension(dir);
  server = await startShops(dir, PORT, { amazon, target });
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      ...shopArgs(PORT),
    ],
  });
  popup = await context.newPage();
  await popup.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
});

test.afterAll(async () => {
  await context?.close();
  await new Promise((done) => (server ? server.close(done) : done(null)));
});

const listed = async (api: WorkerApi): Promise<Order[]> =>
  (await api.get<OrdersResponse>('/v1/orders?limit=100')).orders;

/** What a charge was split into, by name. */
const linesOf = async (api: WorkerApi, charge: Transaction): Promise<string[]> =>
  (await api.dataset()).transactions
    .filter((t) => t.splitParentId === charge.id)
    .map((t) => t.name)
    .sort();

test('a code made in the app connects the extension', async ({ page, backend }) => {
  await open(page, '/orders/extension', 'screen-extension');
  const download = page.waitForEvent('download');
  await page.getByTestId('extension-download').click();
  expect((await download).suggestedFilename()).toBe('passbook-orders.zip');

  await page.getByTestId('extension-make-code').click();
  const code = await page.getByTestId('extension-code').innerText();
  await popup.getByLabel('Code from Passbook').fill(code);
  await popup.getByRole('button', { name: 'Connect' }).click();
  await expect(popup.locator('#backend')).toHaveText(`Sends to ${new URL(backend.url).host}`);

  // The page sees by itself that the code is in use, and stops showing it.
  await expect(page.getByTestId('extension-status')).toContainText('Connected, last used');
  await expect(page.getByTestId('extension-code')).toHaveCount(0);
});

test('the extension brings the orders of both shops', async ({ api }) => {
  const data = await api.dataset();
  const merchants = new Map(data.merchants.map((m) => [m.id, m.name]));
  const amounts = new Set<number>();
  const chargesOf = (source: OrderSource) =>
    data.transactions
      .filter(
        (t) =>
          t.amount < 0 &&
          t.currency === 'USD' &&
          !t.isSplitParent &&
          !t.splitParentId &&
          looksLikeShop(source, merchants.get(t.merchantId ?? '')),
      )
      .sort((a, b) => b.date.localeCompare(a.date))
      // One of each amount, so there's one charge every order can be for.
      .filter((t) => !amounts.has(t.amount) && amounts.add(t.amount));
  const [first, second, third] = chargesOf('amazon');
  lamp = first!;
  parts = [third!, second!];
  store = chargesOf('target')[0]!;

  const day = (t: Transaction) => t.date;
  const cost = (t: Transaction) => -t.amount;
  amazon.orders = [
    {
      number: LAMP_ORDER,
      day: day(lamp),
      boxes: [
        [
          { title: 'Desk lamp', price: 2_000 },
          { title: 'Power strip', price: 1_000 },
        ],
      ],
      total: cost(lamp),
      charges: [{ day: day(lamp), amount: cost(lamp) }],
    },
    {
      number: PARTS_ORDER,
      day: day(parts[0]),
      boxes: [
        [{ title: 'Rain jacket', price: cost(parts[0]) }],
        [
          { title: 'Water bottle', price: 400 },
          { title: 'Bike light', price: cost(parts[1]) - 400 },
        ],
      ],
      total: cost(parts[0]) + cost(parts[1]),
      charges: parts.map((t) => ({ day: day(t), amount: cost(t) })),
    },
  ];
  target.receipts = [
    {
      id: '6307-1101-0045-1234-5',
      at: `${day(store)}T12:34:00-05:00`,
      payments: [
        {
          payment_type: 'CREDITCARD',
          payment_sub_type: 'VISA',
          amount: (cost(store) / 100).toFixed(2),
        },
      ],
      lines: [
        { name: 'Dish soap', quantity: 1, price: '9.00' },
        { name: 'Bath towel', quantity: 2, price: '10.00' },
      ],
    },
  ];

  // Two years take in everything the sample data has, whatever the day of the year.
  for (const period of ['last-year', 'this-year'])
    for (const [shop, card] of [
      ['Amazon', '#card-amazon'],
      ['Target', '#card-target'],
    ] as const) {
      await popup.getByLabel('Orders from', { exact: true }).selectOption(period);
      await popup.getByRole('button', { name: `Get orders from ${shop}` }).click();
      await expect(popup.locator(card).getByRole('button', { name: 'Stop' })).toBeVisible();
      await expect(popup.locator(card)).toContainText(/Nothing new\.|matched to a charge\./, {
        timeout: 60_000,
      });
    }

  const orders = await listed(api);
  const [older, newer] = parts;
  expect(
    orders.map((o) => [o.source, o.matchedTransactionId, o.items.map((i) => i.title)]),
  ).toEqual(
    expect.arrayContaining([
      ['amazon', lamp.id, ['Desk lamp', 'Power strip']],
      ['amazon', older.id, ['Rain jacket']],
      ['amazon', newer.id, ['Water bottle', 'Bike light']],
      ['target', store.id, ['Dish soap', 'Bath towel']],
    ]),
  );
  expect(orders).toHaveLength(4);
});

test('a charge is split by item, undone, and split again', async ({ page, api }) => {
  const order = (await listed(api)).find((o) => o.matchedTransactionId === lamp.id)!;
  await open(page, '/orders', 'screen-orders');
  await expect(page.getByTestId('orders-extension')).toContainText('Connected, last used');
  await page.getByTestId(`order-apply-${order.id}`).click();
  await expect(page.getByTestId('orders-applied')).toContainText('Desk lamp and 1 more');
  expect(await linesOf(api, lamp)).toEqual(['Desk lamp', 'Power strip']);

  // Its row leads to the charge, where the split can be taken back.
  await page.getByTestId('orders-applied').getByTestId(`order-${order.id}`).click();
  await expect(page.getByTestId('split-children')).toContainText('Desk lamp');
  await page.getByTestId('undo-split').click();
  const items = page.getByTestId('transaction-order-items');
  await expect(items).toContainText('Amazon order');
  await expect(items).toContainText(LAMP_ORDER);
  await expect(items).toContainText('Power strip');
  await expect.poll(() => linesOf(api, lamp)).toEqual([]);

  await page.getByTestId('transaction-order-split').click();
  await expect(page.getByTestId('split-children')).toContainText('Power strip');
  await expect(page.getByTestId('transaction-order-split')).toHaveCount(0);
  expect(await linesOf(api, lamp)).toEqual(['Desk lamp', 'Power strip']);
});

test('the rest is split in one go', async ({ page, api }) => {
  await open(page, '/orders', 'screen-orders');
  await page.getByTestId('orders-matched-action').click();
  await expect(page.getByTestId('orders-split-ask')).toContainText('Split 2 charges by item?');
  await page.getByTestId('orders-split-all').click();
  await expect(page.getByTestId('orders-applied')).toContainText('Dish soap and 1 more', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('orders-splitting')).toHaveCount(0);

  // The charge for a single thing has nothing to split.
  await expect(page.getByTestId('orders-matched')).toContainText('Rain jacket');
  await expect(page.getByTestId('orders-matched')).not.toContainText('Split by item');
  expect(await linesOf(api, parts[0])).toEqual([]);
  expect(await linesOf(api, parts[1])).toEqual(['Bike light', 'Water bottle']);
  expect(await linesOf(api, store)).toEqual(['Bath towel (x2)', 'Dish soap']);
});

test('a disconnected extension is told so', async ({ page }) => {
  await open(page, '/orders/extension', 'screen-extension');
  await page.getByTestId('extension-disconnect').click();
  await page.getByTestId('extension-yes').click();
  await expect(page.getByTestId('extension-status')).toHaveCount(0);
  await popup.getByRole('button', { name: 'Send all of them again' }).first().click();
  await expect(popup.locator('#card-amazon')).toContainText(
    'Passbook no longer takes this code. Make a new one there and connect again.',
    { timeout: 60_000 },
  );
});
