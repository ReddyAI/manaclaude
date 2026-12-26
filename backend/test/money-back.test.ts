import { beforeEach, describe, expect, it } from 'vitest';
import type {
  Account,
  Alert,
  FinanceDataset,
  MoneyBack,
  Recap,
  Transaction,
} from '@manaclaude/shared';
import { lookUp, lookupSchema, openBooks } from '../src/ai/lookups';
import { generateRecap } from '../src/ai/jobs/recap';
import { runAlerts } from '../src/ai/jobs/alerts';
import { runNightlyStep, type NightlyState } from '../src/nightly';
import { runMatchers } from '../src/services/money-back';
import { getSettings, updateSettings } from '../src/services/settings';
import { currentPlan } from '../src/services/spending-plan';
import { addAccount, addTxn, db, freshDb, testEnv } from './helpers';
import { connect, getAccessToken, json } from './mcp-client';
import { client } from './worker';

/** What a purchase really cost, on the Worker. Invented data only. */

beforeEach(freshDb);

const api = client().api;
let card: Account;
beforeEach(async () => {
  card = await addAccount({ type: 'credit_card', name: 'Blue card' });
});

const buy = (over: Partial<Transaction> = {}) =>
  addTxn(card, {
    amount: -6_000,
    date: '2026-10-28',
    name: 'Corner Market',
    rawName: 'CORNER MARKET 12',
    categoryId: 'cat_groceries',
    ...over,
  });
const credit = (over: Partial<Transaction> = {}) =>
  addTxn(card, {
    amount: 1_000,
    date: '2026-11-03',
    name: 'Corner Market Offer',
    rawName: 'OFFER CREDIT CORNER MARKET',
    ...over,
  });
const rows = async () => ((await api('GET', '/v1/dataset')).body as FinanceDataset).moneyBack ?? [];
const answer = (creditId: string, body: object) =>
  api<{ moneyBack: MoneyBack[] }>('PUT', `/v1/transactions/${creditId}/money-back`, body);

/** The nightly work from start to finish. */
async function night(now: Date) {
  for (let i = 0; i < 500; i += 1) {
    await runNightlyStep(testEnv, now, {
      now: () => now,
      fetch: async () => {
        throw new Error('Unexpected network');
      },
    });
    const row = await db.prepare('SELECT state FROM nightly_state').first<string>('state');
    if (row && (JSON.parse(row) as NightlyState).phase === 'done') return;
  }
  throw new Error('The nightly work did not finish.');
}

/** What each place that adds up says about a month: spending, groceries and income. */
async function everywhere(month: '2026-10' | '2026-11') {
  const settings = await getSettings(db);
  const [from, to] = [`${month}-01`, month === '2026-10' ? '2026-10-31' : '2026-11-30'];
  const books = await openBooks(db, settings, '2026-11-30');
  const look = async (q: object) => (await lookUp(books, lookupSchema.parse(q))).found;
  const { raw } = client();
  const mcp = await connect(raw, await getAccessToken(raw));
  const tool = json(
    await mcp.callTool({ name: 'spending_summary', arguments: { from, to } }),
  ) as unknown as {
    spending: { minor: number };
    income: { minor: number };
    byCategory: { categoryId: string; amount: { minor: number } }[];
  };
  const budget = json(
    await mcp.callTool({ name: 'budget_status', arguments: { month } }),
  ) as unknown as { budgets: { spent: { minor: number } }[] };
  const recap = await generateRecap(testEnv, 'monthly', { start: from, end: to });
  return {
    connector: [
      tool.spending.minor,
      tool.byCategory.find((c) => c.categoryId === 'cat_groceries')?.amount.minor ?? 0,
      tool.income.minor,
    ],
    connectorBudget: budget.budgets[0]?.spent.minor,
    recap: [
      recap.spending,
      recap.topCategories.find((c) => c.categoryId === 'cat_groceries')?.amount ?? 0,
      recap.income,
    ],
    biggest: recap.biggestTransactions[0]?.amount,
    ai: (await look({ kind: 'spending', from: month, to: month })).split('\n')[0],
    aiBudget: (await look({ kind: 'budgets', from: month })).split('\n')[1],
  };
}

describe('what a purchase cost', () => {
  it('is the same in every total, in the month and category of the purchase', async () => {
    await db
      .prepare(
        `INSERT INTO budgets(id, category_id, month, amount, currency) VALUES
        ('one', 'cat_groceries', '2026-10', 20000, 'USD'), ('two', 'cat_groceries', '2026-11', 20000, 'USD')`,
      )
      .run();
    const purchase = await buy();
    await buy({ amount: -2_500, date: '2026-11-10', name: 'Greenleaf', rawName: 'GREENLEAF' });
    const back = await credit();

    // Tied to nothing it is income in the month it came, as before.
    expect(await everywhere('2026-10')).toMatchObject({
      connector: [6_000, 6_000, 0],
      connectorBudget: 6_000,
      recap: [6_000, 6_000, 0],
    });
    expect(await everywhere('2026-11')).toMatchObject({
      connector: [2_500, 2_500, 1_000],
      recap: [2_500, 2_500, 1_000],
    });

    expect(await runMatchers(db, '2026-11-05')).toMatchObject({
      linked: 0,
      moneyBack: { linked: 1, suggested: 0 },
    });
    expect(await rows()).toMatchObject([
      { purchaseId: purchase.id, creditId: back.id, status: 'auto', kind: 'offer', amount: 1_000 },
    ]);
    expect(await everywhere('2026-10')).toEqual({
      connector: [5_000, 5_000, 0],
      connectorBudget: 5_000,
      recap: [5_000, 5_000, 0],
      biggest: 5_000,
      ai: 'Spending $50.00, income $0.00, so $50.00 more went out than came in.',
      aiBudget: 'Groceries: planned $200.00, spent $50.00, $150.00 left',
    });
    expect(await everywhere('2026-11')).toEqual({
      connector: [2_500, 2_500, 0],
      connectorBudget: 2_500,
      recap: [2_500, 2_500, 0],
      biggest: 2_500,
      ai: 'Spending $25.00, income $0.00, so $25.00 more went out than came in.',
      aiBudget: 'Groceries: planned $200.00, spent $25.00, $175.00 left',
    });
    expect(await runMatchers(db, '2026-11-05')).toMatchObject({
      moneyBack: { linked: 0, suggested: 0 },
    });
  });

  it('is in the recap that the nightly job writes page by page', async () => {
    // More entries than one page holds, with the credit far from its purchase.
    const purchase = await buy({ id: 'txn_zz' });
    for (let i = 0; i < 20; i += 1)
      await buy({
        id: `txn_m${i}`,
        amount: -100 - i,
        name: `Shop ${String.fromCharCode(65 + i)}`,
        rawName: `SHOP ${String.fromCharCode(65 + i)}`,
      });
    await credit({ id: 'txn_aa' });
    await answer('txn_aa', { purchaseId: purchase.id });
    await night(new Date('2026-11-05T06:32:00Z'));
    const { recaps } = (await api('GET', '/v1/recaps?kind=monthly')).body as { recaps: Recap[] };
    const october = recaps.find((r) => r.periodStart === '2026-10-01')!;
    expect(october).toMatchObject({ spending: 5_000 + 20 * 100 + 190, income: 0 });
    expect(october.biggestTransactions[0]).toEqual({ transactionId: 'txn_zz', amount: 5_000 });
  });

  it('is what the assistant says about the shop, and it says where the credit went', async () => {
    const purchase = await buy();
    const back = await credit({ name: 'Statement credit', rawName: 'STATEMENT CREDIT' });
    await answer(back.id, { purchaseId: purchase.id });
    const look = async (q: object) =>
      (
        await lookUp(
          await openBooks(db, await getSettings(db), '2026-11-30'),
          lookupSchema.parse(q),
        )
      ).found;
    // The credit names no shop and came in another month.
    expect(await look({ kind: 'transactions', text: 'corner', from: '2026-10', to: '2026-10' }))
      .toBe(`1 found. Spending $50.00, income $0.00.
Each is: date | name | amount, minus is money out | category | account. Newest first:
2026-10-28 | Corner Market | -$60.00 | Groceries | Blue card | $10.00 came back, so it cost $50.00`);
    expect(await look({ kind: 'spending', by: 'shop', from: '2026-10', to: '2026-11' })).toContain(
      'Corner Market: $50.00 in 1',
    );
    expect(await look({ kind: 'spending', by: 'month', from: '2026-10', to: '2026-11' })).toBe(
      'Spending $50.00, income $0.00, so $50.00 more went out than came in.\n2026-10: spending $50.00, income $0.00',
    );
    expect(await look({ kind: 'transactions', from: '2026-11', to: '2026-11' })).toContain(
      'money back for Corner Market of 2026-10-28, counted there',
    );
  });

  it('lowers what this month has left, and a bill by what came back for it', async () => {
    await buy({ date: '2026-11-02' });
    await credit();
    await runMatchers(db, '2026-11-05');
    const plan = await currentPlan(db, await getSettings(db), '2026-11-05', 'USD');
    expect(plan.spentOutsideBills?.minor).toBe(5_000);
    expect(plan.received?.minor).toBe(0);
  });

  it('takes cash back off spending once that is switched on, everywhere alike', async () => {
    await updateSettings(db, {
      moneyPolicies: { cashBack: 'reduce_category' },
      cardRewards: {
        [card.id]: { rates: [{ categoryId: 'cat_groceries', percent: '3' }], since: '2026-01-01' },
      },
    });
    const purchase = await buy();
    const back = await credit();
    await answer(back.id, { purchaseId: purchase.id });
    // $60.00 less the offer of $10.00 and 3% of $60.00.
    expect(await everywhere('2026-10')).toMatchObject({
      connector: [4_820, 4_820, 0],
      recap: [4_820, 4_820, 0],
      biggest: 4_820,
    });
    await night(new Date('2026-11-05T06:32:00Z'));
    const { recaps } = (await api('GET', '/v1/recaps?kind=monthly')).body as { recaps: Recap[] };
    expect(recaps.find((r) => r.periodStart === '2026-10-01')).toMatchObject({ spending: 4_820 });
  });
});

describe('answering what money is for', () => {
  it('asks when several purchases could be it, and takes the answer', async () => {
    const first = await buy();
    const second = await buy({ date: '2026-10-30', amount: -4_000 });
    const back = await credit();
    await runMatchers(db, '2026-11-05');
    expect((await rows()).map((m) => [m.status, m.purchaseId]).sort()).toEqual(
      [
        ['suggested', first.id],
        ['suggested', second.id],
      ].sort(),
    );
    const said = await answer(back.id, { purchaseId: first.id });
    expect(said.status).toBe(200);
    expect(said.body.moneyBack).toMatchObject([
      { purchaseId: first.id, status: 'confirmed', matchedBy: 'user' },
    ]);
    // Another purchase after all: the first one is not proposed again.
    const other = await answer(back.id, { purchaseId: second.id });
    expect(other.body.moneyBack.map((m) => [m.purchaseId, m.status])).toEqual([
      [first.id, 'rejected'],
      [second.id, 'confirmed'],
    ]);
    const undone = await api<{ moneyBack: MoneyBack[] }>(
      'DELETE',
      `/v1/transactions/${back.id}/money-back`,
    );
    expect(undone.body.moneyBack.map((m) => m.status)).toEqual(['rejected', 'rejected']);
    await runMatchers(db, '2026-11-05');
    expect((await rows()).every((m) => m.status === 'rejected')).toBe(true);
  });

  it('keeps cash back and an entry for no purchase, and forgets them again', async () => {
    await buy();
    const back = await credit();
    expect((await answer(back.id, { as: 'none' })).body.moneyBack).toMatchObject([
      { purchaseId: null, status: 'rejected' },
    ]);
    await runMatchers(db, '2026-11-05');
    expect(await rows()).toHaveLength(1);
    expect((await answer(back.id, { as: 'cash_back' })).body.moneyBack).toMatchObject([
      { purchaseId: null, status: 'confirmed', kind: 'cash_back' },
    ]);
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw));
    const november = { from: '2026-11-01', to: '2026-11-30' };
    expect(
      json(await mcp.callTool({ name: 'spending_summary', arguments: november })),
    ).toMatchObject({ income: { minor: 0 } });
    await api('DELETE', `/v1/transactions/${back.id}/money-back`);
    expect(await rows()).toMatchObject([{ status: 'rejected', purchaseId: null }]);
    await api('DELETE', `/v1/transactions/${back.id}/money-back`);
    expect(await rows()).toEqual([]);
  });

  it('refuses what cannot be, in words', async () => {
    const purchase = await buy({ amount: -500 });
    const back = await credit();
    const other = await addAccount({ type: 'credit_card', currency: 'INR' });
    const elsewhere = await addTxn(other, { amount: -90_000, date: '2026-10-28' });
    for (const [body, message] of [
      [{ purchaseId: purchase.id }, 'That is more than the purchase cost.'],
      [{ purchaseId: back.id }, 'Money can only come back for a purchase.'],
      [
        { purchaseId: elsewhere.id },
        'The purchase is in another currency than the money that came back.',
      ],
    ] as const) {
      const res = await answer(back.id, body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ message });
    }
    expect((await answer(purchase.id, { as: 'none' })).status).toBe(400);
    expect((await answer('nothing', { as: 'none' })).status).toBe(404);
    expect((await answer(back.id, { as: 'gift' })).status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it('goes with either of its entries when that is deleted', async () => {
    const purchase = await buy();
    const back = await credit();
    await answer(back.id, { purchaseId: purchase.id });
    await db.prepare('DELETE FROM transactions WHERE id = ?').bind(purchase.id).run();
    expect(await rows()).toEqual([]);
  });

  it('is no transfer any more once it is linked', async () => {
    const bank = await addAccount({ type: 'checking' });
    const purchase = await buy();
    const back = await credit({ rawName: 'CREDIT PAYMENT' });
    await answer(back.id, { purchaseId: purchase.id });
    await addTxn(bank, { amount: -1_000, date: '2026-11-03', rawName: 'PAYMENT' });
    expect(await runMatchers(db, '2026-11-05')).toMatchObject({ linked: 0, suggested: 0 });
  });
});

describe('money that will come', () => {
  const expected = (id: string, amount: number) =>
    api<{ moneyBack: MoneyBack }>('POST', `/v1/transactions/${id}/money-back/expected`, { amount });

  it('counts once it is there', async () => {
    const purchase = await buy({ name: 'Greenleaf', rawName: 'GREENLEAF' });
    await buy();
    const res = await expected(purchase.id, 1_000);
    expect(res.status).toBe(201);
    expect((await expected(purchase.id, 5_100)).status).toBe(400);
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw));
    const greenleaf = async () =>
      (
        json(
          await mcp.callTool({ name: 'search_transactions', arguments: { query: 'greenleaf' } }),
        ) as { transactions: unknown[] }
      ).transactions[0];
    expect(await greenleaf()).toMatchObject({ stillExpected: { minor: 1_000 } });

    // The text names no shop, but the amount is the one that was waited for.
    const back = await credit({ name: 'Statement credit', rawName: 'STATEMENT CREDIT' });
    await runMatchers(db, '2026-11-05');
    expect(await rows()).toMatchObject([
      { id: res.body.moneyBack.id, creditId: back.id, status: 'auto' },
    ]);
    expect(await greenleaf()).toMatchObject({
      cost: { minor: -5_000 },
      cameBack: { minor: 1_000 },
    });
  });

  it('gets an alert when it is not there after 30 days, until it comes', async () => {
    const purchase = await buy();
    const row = (await expected(purchase.id, 1_000)).body.moneyBack;
    const at = (day: string) =>
      db
        .prepare('UPDATE money_back SET created_at = ? WHERE id = ?')
        .bind(`${day}T12:00:00.000Z`, row.id)
        .run();
    const alerts = async () =>
      ((await api('GET', '/v1/alerts')).body as { alerts: Alert[] }).alerts.map((a) => [
        a.type,
        a.transactionId,
        a.message,
      ]);
    await at('2026-10-30');
    await runAlerts(testEnv, '2026-11-28');
    expect(await alerts()).toEqual([]);
    await runAlerts(testEnv, '2026-11-29');
    await night(new Date('2026-11-29T06:32:00Z'));
    expect(await alerts()).toEqual([
      [
        'money_back',
        purchase.id,
        "$10.00 should have come back for Corner Market (Oct 28), and hasn't yet. Ask the shop or the card company.",
      ],
    ]);
    await credit();
    await runMatchers(db, '2026-11-30');
    expect(await alerts()).toEqual([]);
  });

  it('can be called off, as long as it has not arrived', async () => {
    const purchase = await buy();
    const row = (await expected(purchase.id, 1_000)).body.moneyBack;
    expect((await api('DELETE', `/v1/money-back/${row.id}`)).status).toBe(200);
    expect((await api('DELETE', `/v1/money-back/${row.id}`)).status).toBe(404);
    const again = (await expected(purchase.id, 1_000)).body.moneyBack;
    await credit();
    await runMatchers(db, '2026-11-05');
    expect((await api('DELETE', `/v1/money-back/${again.id}`)).status).toBe(409);
  });
});

it('an assistant can say what a credit is for, and what to expect', async () => {
  await updateSettings(db, { mcpWriteToolsEnabled: true });
  const purchase = await buy();
  const back = await credit({ name: 'Statement credit', rawName: 'STATEMENT CREDIT' });
  const { raw } = client();
  const mcp = await connect(raw, await getAccessToken(raw));
  const call = async (name: string, args: object) =>
    json(await mcp.callTool({ name, arguments: args as Record<string, unknown> }));
  expect(await call('expect_money_back', { purchaseId: purchase.id, amount: 1_000 })).toMatchObject(
    { purchase: { stillExpected: { formatted: '$10.00' } } },
  );
  expect(
    await call('link_money_back', { creditId: back.id, purchaseId: purchase.id }),
  ).toMatchObject({
    credit: { moneyBackFor: { id: purchase.id, name: 'Corner Market', date: '2026-10-28' } },
    purchase: { cost: { formatted: '−$50.00' }, cameBack: { formatted: '$10.00' } },
  });
  expect(await rows()).toHaveLength(1);
  await call('link_money_back', { creditId: back.id, otherwise: 'undo' });
  expect(await rows()).toMatchObject([{ status: 'rejected' }]);
  await call('link_money_back', { creditId: back.id, otherwise: 'cash_back' });
  expect((await rows()).find((m) => m.status === 'confirmed')).toMatchObject({ purchaseId: null });
});
