import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { looksLikeAmazon, type FinanceDataset } from '@manaclaude/shared';
import type { Page } from '@playwright/test';
import { auditPage, type Finding } from './harness/audit';
import { startFakeAi } from './harness/fakeAi';
import { expect, open, test, type WorkerApi } from './fixtures';

/**
 * Block U's screen-by-screen check: every screen and sheet, in every look and
 * colour scheme, at both widths. Takes a screenshot of each and writes what
 * the in-page checks find to audit.json. Slow, so it runs only on demand:
 *
 *   E2E_AUDIT=1 npm run e2e -w @manaclaude/mobile -- audit
 *   E2E_AUDIT=orders,sheet-venmo npm run e2e -w @manaclaude/mobile -- audit    only these
 *
 * It never fails on a finding; it is for a person to read. Checks that must
 * not regress live in the regular suite (layout.spec.ts).
 */
test.skip(!process.env.E2E_AUDIT, 'Set E2E_AUDIT=1 to run the screen audit.');
test.setTimeout(20 * 60_000);

const LOOKS = ['midnight', 'warm', 'compact'] as const;
const SCHEMES = ['light', 'dark'] as const;

interface Ids {
  txn: string;
  cashAccount: string;
  /** A charge with the shop order it was for. */
  bought: string;
}

const PERSON = 'tag_person_audit';
const GIFT_CARD = 'pass_audit';

/** What the sample data has nothing of: orders, a gift card and a purchase shared with someone. Invented, and the same each time. */
async function plant(api: WorkerApi, data: FinanceDataset): Promise<Pick<Ids, 'bought'>> {
  const merchants = new Map(data.merchants.map((m) => [m.id, m.name]));
  const whole = data.transactions.filter(
    (t) => t.amount < 0 && !t.splitParentId && !t.transferLinkId && t.currency === 'USD',
  );
  const bought = whole
    .filter((t) => looksLikeAmazon(merchants.get(t.merchantId ?? '')))
    .sort((a, b) => b.date.localeCompare(a.date))[0]!;
  const items = [
    { title: 'Desk lamp with a clamp and a warm bulb', quantity: 1, amount: 2_400 },
    { title: 'Power strip', quantity: 2, amount: 1_600 },
  ];
  await api.send('POST', '/v1/orders/import', {
    source: 'amazon',
    orders: [
      {
        externalOrderId: '112-0000001-0000001',
        orderedOn: bought.date,
        total: -bought.amount,
        currency: 'USD',
        items,
      },
      {
        externalOrderId: '112-0000002-0000002',
        orderedOn: bought.date,
        total: 12_345,
        currency: 'USD',
        items: [{ title: 'Rain jacket', quantity: 1, amount: 12_345 }],
      },
    ],
  });
  await api.send('PUT', `/v1/passes/${GIFT_CARD}`, {
    kind: 'gift_card',
    name: 'Corner Books, birthday',
    merchant: 'Corner Books',
    currency: 'USD',
    startingBalance: 5_000,
    entries: [{ id: 'spent', date: bought.date, amount: -1_250, note: 'Paperbacks' }],
    code: '5901234123457',
    codeFormat: 'code128',
    codeKind: 'ean13',
    expiresOn: null,
    notes: null,
    archived: false,
  });
  await api.send('PUT', `/v1/tags/${PERSON}`, { name: 'Priya Nair', color: 'c4' });
  const shared = whole.find((t) => t.categoryId === 'cat_groceries' && t.amount < -2_000);
  if (shared && !data.transactions.some((t) => t.tagIds.includes(PERSON))) {
    const theirs = Math.trunc(shared.amount / 2);
    await api.send('POST', `/v1/transactions/${shared.id}/split`, {
      idempotencyKey: `share_${shared.id}`,
      lines: [
        { amount: shared.amount - theirs, categoryId: shared.categoryId },
        {
          amount: theirs,
          categoryId: null,
          name: 'Priya Nair',
          tagIds: [PERSON],
          kind: 'transfer',
        },
      ],
    });
  }
  return { bought: bought.id };
}

const SCREENS: [name: string, route: (ids: Ids) => string, testId: string][] = [
  ['home', () => '/', 'screen-dashboard'],
  ['transactions', () => '/transactions', 'screen-transactions'],
  ['transaction', (i) => `/transactions/${i.txn}`, 'screen-transaction'],
  ['transaction-bought', (i) => `/transactions/${i.bought}`, 'screen-transaction'],
  ['transaction-list', () => '/transactions/list?title=Coffee&q=coffee', 'screen-transaction-list'],
  ['orders', () => '/orders', 'screen-orders'],
  ['orders-extension', () => '/orders/extension', 'screen-extension'],
  ['passes', () => '/passes', 'screen-passes'],
  ['pass', () => `/passes/${GIFT_CARD}`, 'screen-pass'],
  ['shared', () => '/shared', 'screen-shared'],
  ['person', () => `/shared/${PERSON}`, 'screen-person'],
  ['review', () => '/transactions/review', 'screen-review'],
  ['transfers', () => '/transactions/transfers', 'screen-possible-transfers'],
  ['receipts', () => '/transactions/receipts', 'screen-receipts-to-attach'],
  ['accounts', () => '/accounts', 'screen-accounts'],
  ['account', () => '/accounts/acc_checking', 'screen-account'],
  ['budgets', () => '/budgets', 'screen-budgets'],
  ['networth', () => '/networth', 'screen-networth'],
  ['investments', () => '/networth/investments', 'screen-investments'],
  ['position', () => '/networth/investments/hold_brokerage_vti', 'screen-position'],
  ['trades', () => '/networth/investments/activity', 'screen-investment-activity'],
  ['debts', () => '/networth/debts', 'screen-debts'],
  ['card', () => '/accounts/acc_card_cashback', 'screen-account'],
  ['recurring', () => '/recurring', 'screen-recurring'],
  ['bill', () => '/recurring/rec_netflix', 'screen-bill'],
  ['settings', () => '/settings', 'screen-settings'],
  ['settings-display', () => '/settings/display', 'screen-settings-display'],
  ['settings-budgets', () => '/settings/budgets', 'screen-settings-budgets'],
  ['settings-money', () => '/settings/money', 'screen-settings-money'],
  ['settings-review', () => '/settings/review', 'screen-settings-review'],
  ['settings-rates', () => '/settings/rates', 'screen-settings-rates'],
  ['settings-export', () => '/settings/export', 'screen-settings-export'],
  ['settings-ai', () => '/settings/ai', 'screen-settings-ai'],
  ['settings-backend', () => '/settings/backend', 'screen-settings-backend'],
  ['planning', () => '/planning', 'screen-planning'],
  ['recap-month', () => '/recaps/month', 'screen-recap-monthly'],
  ['recap-week', () => '/recaps/weekly', 'screen-recap-weekly'],
  ['recap-year', () => '/recaps/year', 'screen-recap-year'],
  ['reports', () => '/reports', 'screen-cash-flow'],
  ['category', () => '/reports/category?id=cat_groceries&side=spending', 'screen-category'],
  ['insights', () => '/insights', 'screen-insights'],
  ['alerts', () => '/alerts', 'screen-alerts'],
  ['ask', () => '/ask', 'screen-ask'],
  ['assistants', () => '/assistants', 'screen-assistant'],
  ['categories', () => '/categories', 'screen-categories'],
  ['import', () => '/import', 'screen-import'],
  ['link', () => '/link', 'screen-link'],
  ['status', () => '/status', 'screen-status'],
  ['rules', () => '/rules', 'screen-rules'],
  ['vault', () => '/vault', 'screen-vault'],
  ['history', () => '/history', 'screen-history'],
  ['bank-reviews', () => '/history/reviews', 'screen-bank-reviews'],
];

interface Sheet {
  name: string;
  route: (ids: Ids) => string;
  screen: string;
  sheet: string;
  open: (page: Page, ids: Ids) => Promise<void>;
}

const click = (testId: string) => async (page: Page) => {
  await page.getByTestId(testId).first().click();
};

/** Something on Budgets' second view. */
const onPlan = (testId: string) => async (page: Page) => {
  await page.getByRole('radio', { name: 'Spending plan' }).click();
  await click(testId)(page);
};

const SHEETS: Sheet[] = [
  {
    name: 'assistant',
    route: () => '/',
    screen: 'screen-dashboard',
    sheet: 'assistant-sheet',
    open: click('ask-entry'),
  },
  {
    name: 'home-cards',
    route: () => '/',
    screen: 'screen-dashboard',
    sheet: 'home-cards-sheet',
    open: click('home-choose-cards'),
  },
  {
    name: 'filter',
    route: () => '/transactions',
    screen: 'screen-transactions',
    sheet: 'filter-sheet',
    open: click('open-filter'),
  },
  {
    name: 'share',
    route: (i) => `/transactions/${i.txn}`,
    screen: 'screen-transaction',
    sheet: 'share-sheet',
    open: click('share-transaction'),
  },
  {
    name: 'amazon-file',
    route: () => '/orders',
    screen: 'screen-orders',
    sheet: 'orders-file-sheet',
    open: click('orders-file'),
  },
  {
    name: 'venmo',
    route: () => '/import',
    screen: 'screen-import',
    sheet: 'import-venmo-sheet',
    open: click('import-open-venmo'),
  },
  {
    name: 'pass-add',
    route: () => '/passes',
    screen: 'screen-passes',
    sheet: 'pass-sheet',
    open: click('passes-add'),
  },
  {
    name: 'ai-model',
    route: () => '/settings/ai',
    screen: 'screen-settings-ai',
    sheet: 'ai-model-sheet',
    open: click('ai-model'),
  },
  {
    name: 'rate',
    route: () => '/',
    screen: 'screen-dashboard',
    sheet: 'rate-sheet',
    // A tap changes the display currency; the rate sheet needs a long press.
    open: async (p) => {
      await p.getByTestId('currency-chip').first().click({ delay: 900 });
    },
  },
  {
    name: 'cash',
    route: () => '/transactions',
    screen: 'screen-transactions',
    sheet: 'cash-sheet',
    open: click('cash-quick-add'),
  },
  {
    name: 'transaction-detail',
    route: () => '/transactions',
    screen: 'screen-transactions',
    sheet: 'transaction-detail',
    open: (p, i) => click(`txn-${i.txn}`)(p),
  },
  {
    name: 'category-picker',
    route: () => '/transactions',
    screen: 'screen-transactions',
    sheet: 'category-picker',
    open: async (p, i) => {
      await click(`txn-${i.txn}`)(p);
      await click('change-category')(p);
    },
  },
  {
    name: 'edit-transaction',
    route: () => '/transactions',
    screen: 'screen-transactions',
    sheet: 'edit-transaction-sheet',
    open: async (p, i) => {
      await click(`txn-${i.txn}`)(p);
      await click('edit-transaction')(p);
    },
  },
  {
    name: 'link-transfer',
    route: () => '/transactions',
    screen: 'screen-transactions',
    sheet: 'link-sheet',
    open: async (p, i) => {
      await click(`txn-${i.txn}`)(p);
      await click('link-transfer')(p);
    },
  },
  {
    name: 'manual-account',
    route: () => '/accounts',
    screen: 'screen-accounts',
    sheet: 'manual-account-sheet',
    open: async (p) => {
      await p.getByRole('radio', { name: 'Connectors' }).click();
      await click('add-manual-account')(p);
    },
  },
  {
    name: 'cash-account',
    route: () => '/accounts',
    screen: 'screen-accounts',
    sheet: 'cash-account-sheet',
    open: async (p) => {
      await p.getByRole('radio', { name: 'Connectors' }).click();
      await click('add-cash-account')(p);
    },
  },
  {
    name: 'account-edit',
    route: (i) => `/accounts/${i.cashAccount}`,
    screen: 'screen-account',
    sheet: 'account-edit-sheet',
    open: click('account-edit'),
  },
  {
    name: 'account-remove',
    route: (i) => `/accounts/${i.cashAccount}`,
    screen: 'screen-account',
    sheet: 'remove-account-sheet',
    open: click('account-remove'),
  },
  {
    name: 'ai-jobs',
    route: () => '/settings/ai',
    screen: 'screen-settings-ai',
    sheet: 'ai-jobs-sheet',
    open: click('settings-ai-jobs'),
  },
  {
    name: 'budget-edit',
    route: () => '/reports/category?id=cat_groceries&side=spending',
    screen: 'screen-category',
    sheet: 'budget-edit-sheet',
    open: click('category-budget-edit'),
  },
  {
    name: 'category',
    route: () => '/categories',
    screen: 'screen-categories',
    sheet: 'category-sheet',
    open: click('category-row-cat_coffee'),
  },
  {
    name: 'category-add',
    route: () => '/categories',
    screen: 'screen-categories',
    sheet: 'category-add-sheet',
    open: click('category-add'),
  },
  {
    name: 'bill-edit',
    route: () => '/recurring/rec_netflix',
    screen: 'screen-bill',
    sheet: 'edit-bill-sheet',
    open: click('bill-edit'),
  },
  {
    name: 'billing',
    route: () => '/recurring/rec_gym',
    screen: 'screen-bill',
    sheet: 'billing-sheet',
    open: click('bill-billed-by'),
  },
  {
    name: 'bill-pick',
    route: (i) => `/transactions/${i.txn}`,
    screen: 'screen-transaction',
    sheet: 'bill-pick-sheet',
    open: click('pick-bill'),
  },
  {
    name: 'debt',
    route: () => '/networth/debts',
    screen: 'screen-debts',
    sheet: 'debt-sheet',
    open: click('debt-acc_card_cashback'),
  },
  {
    name: 'plan-income',
    route: () => '/budgets',
    screen: 'screen-budgets',
    sheet: 'plan-income-sheet',
    open: onPlan('plan-income'),
  },
  {
    name: 'plan-savings',
    route: () => '/budgets',
    screen: 'screen-budgets',
    sheet: 'plan-savings-sheet',
    open: onPlan('plan-savings'),
  },
  {
    name: 'planned-cost',
    route: () => '/budgets',
    screen: 'screen-budgets',
    sheet: 'planned-cost-sheet',
    open: onPlan('planned-cost-add'),
  },
];

/** The pages asked for by name, or null for all of them. */
const ONLY =
  process.env.E2E_AUDIT && process.env.E2E_AUDIT !== '1'
    ? new Set(process.env.E2E_AUDIT.split(','))
    : null;
const wanted = (name: string) => !ONLY || ONLY.has(name);

const outDir = path.join(
  process.env.E2E_OUT_DIR ?? path.join(os.tmpdir(), 'passbook-e2e-results'),
  'audit',
);

for (const look of LOOKS) {
  for (const scheme of SCHEMES) {
    test(`audit ${look} ${scheme}`, async ({ page, api, errors }, info) => {
      // A button that isn't there is noted as "not opened" and the audit goes on.
      page.setDefaultTimeout(10_000);
      // A service with models to pick from, played by the stand-in.
      const ai = await startFakeAi(() => ({ status: 'done' }));
      const aiProvider = 'openai_compatible';
      await api.send('PATCH', '/v1/settings', { look, colorScheme: scheme, aiProvider });
      await page.emulateMedia({ colorScheme: scheme });
      const planted = await plant(api, await api.dataset());
      const data = await api.dataset();
      const ids: Ids = {
        ...planted,
        txn: data.transactions.find(
          (t) => t.amount < 0 && !t.transferLinkId && !t.isSplitParent && !t.splitParentId,
        )!.id,
        cashAccount: data.accounts.find((a) => a.type === 'cash' && a.currency === 'CHF')!.id,
      };
      const dir = path.join(outDir, info.project.name, `${look}-${scheme}`);
      fs.mkdirSync(dir, { recursive: true });
      const results: { page: string; findings: Finding[] | 'not opened' }[] = [];

      for (const [name, route, testId] of SCREENS.filter(([n]) => wanted(n))) {
        await open(page, route(ids), testId);
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
        results.push({ page: name, findings: await auditPage(page) });
      }
      for (const s of SHEETS.filter((x) => wanted(`sheet-${x.name}`))) {
        await open(page, s.route(ids), s.screen);
        try {
          await s.open(page, ids);
          const sheet = page.getByTestId(s.sheet).first();
          await expect(sheet).toBeVisible({ timeout: 5_000 });
          await page.waitForTimeout(500);
          await page.screenshot({ path: path.join(dir, `sheet-${s.name}.png`) });
          results.push({ page: `sheet ${s.name}`, findings: await auditPage(page, sheet) });
        } catch {
          await page.screenshot({ path: path.join(dir, `not-opened-${s.name}.png`) });
          results.push({ page: `sheet ${s.name}`, findings: 'not opened' });
        }
      }
      await ai.close();
      fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify(results, null, 2));
      // A broken page is still worth knowing about, but not as a failed audit.
      if (errors.length) fs.writeFileSync(path.join(dir, 'errors.json'), JSON.stringify(errors));
      errors.length = 0;
    });
  }
}
