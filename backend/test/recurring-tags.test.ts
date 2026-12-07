import { beforeEach, describe, expect, it } from 'vitest';
import { runRecurringDetection } from '../src/ai/jobs/recurring';
import { selectAll } from '../src/db/table';
import { recurringTable, tagsTable, transactionsTable } from '../src/db/tables';
import { addAccount, addTxn, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Bills and subscriptions added or deleted by hand, and new tags. Invented data only. */

const db = testEnv.DB;
beforeEach(freshDb);

const bill = (patch: Record<string, unknown> = {}) => ({
  id: 'rec_user_e2e_1',
  name: 'Invented gym',
  kind: 'subscription',
  frequency: 'monthly',
  expectedAmount: -2_500,
  currency: 'USD',
  accountId: null,
  categoryId: null,
  nextDueDate: '2026-12-15',
  isVariable: false,
  ...patch,
});

describe('bills and subscriptions by hand', () => {
  it('adds one under the id the app chose, and the same request again makes nothing twice', async () => {
    const api = client().api;
    const first = await api('POST', '/v1/recurring', bill({ name: '  Invented gym ' }));
    expect(first.status).toBe(201);
    expect(first.body).toEqual({
      recurring: {
        ...bill(),
        merchantId: null,
        lastDate: null,
        status: 'active',
        decision: null,
        priceHistory: [],
        detectedBy: 'user',
        aiConfidence: null,
      },
      created: true,
    });
    const again = await api('POST', '/v1/recurring', bill());
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false, recurring: { id: 'rec_user_e2e_1' } });
    expect(await selectAll(db, recurringTable)).toHaveLength(1);
    const data = (await api('GET', '/v1/dataset')).body as { recurring: { id: string }[] };
    expect(data.recurring.map((r) => r.id)).toEqual(['rec_user_e2e_1']);
  });

  it('is matched to its transactions later, keeping its name and kind, not doubled', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const api = client().api;
    await api(
      'POST',
      '/v1/recurring',
      bill({ name: 'Streamflix', accountId: card.id, expectedAmount: -1_549 }),
    );
    for (const date of ['2026-08-12', '2026-09-12', '2026-10-12'])
      await addTxn(card, { date, amount: -1_549, rawName: 'STREAMFLIX.COM 866-555' });
    await runRecurringDetection(testEnv);
    const items = await selectAll(db, recurringTable);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'rec_user_e2e_1',
      name: 'Streamflix',
      kind: 'subscription',
      detectedBy: 'user',
      lastDate: '2026-10-12',
      nextDueDate: '2026-11-12',
    });
    expect(items[0]!.priceHistory).toHaveLength(3);
  });

  it('deletes one and clears it from its transactions; the answer is the same twice', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const api = client().api;
    await api('POST', '/v1/recurring', bill({ accountId: card.id }));
    const t = await addTxn(card, { date: '2026-10-12', amount: -2_500, rawName: 'Invented gym' });
    await db
      .prepare('UPDATE transactions SET recurring_id = ? WHERE id = ?')
      .bind('rec_user_e2e_1', t.id)
      .run();
    expect((await api('DELETE', '/v1/recurring/rec_user_e2e_1')).body).toEqual({ deleted: true });
    expect((await api('DELETE', '/v1/recurring/rec_user_e2e_1')).body).toEqual({ deleted: false });
    expect(await selectAll(db, recurringTable)).toEqual([]);
    expect((await selectAll(db, transactionsTable))[0]!.recurringId).toBeNull();
    const names = await db
      .prepare("SELECT count(*) AS n FROM nightly_names WHERE kind = 'recurring'")
      .first<{ n: number }>();
    expect(names?.n).toBe(0);
  });

  it.each([
    ['income below 0', bill({ kind: 'income', expectedAmount: -100 })],
    ['a bill above 0', bill({ kind: 'bill', expectedAmount: 100 })],
    ['an amount of 0', bill({ expectedAmount: 0 })],
    ['an empty name', bill({ name: ' ' })],
    ['an unknown frequency', bill({ frequency: 'daily' })],
    ['a transfer', bill({ kind: 'transfer' })],
    ['an impossible date', bill({ nextDueDate: '2026-02-30' })],
    ['an unknown account', bill({ accountId: 'acc_missing' })],
    ['an unknown category', bill({ categoryId: 'cat_missing' })],
    ['a bad id', bill({ id: 'rec user' })],
    ['an extra field', bill({ status: 'cancelled' })],
  ])('refuses %s and saves nothing', async (_what, body) => {
    const res = await client().api('POST', '/v1/recurring', body);
    expect(res.status).toBe(400);
    expect(await selectAll(db, recurringTable)).toEqual([]);
  });
});

describe('tags', () => {
  it('makes a tag under the id the app chose, renames it, and refuses a second of the same name', async () => {
    const api = client().api;
    const made = await api('PUT', '/v1/tags/tag_e2e_1', { name: ' Trip 2027 ', color: 'c4' });
    expect(made.status).toBe(201);
    expect(made.body).toEqual({
      tag: { id: 'tag_e2e_1', name: 'Trip 2027', color: 'c4' },
      created: true,
    });
    const again = await api('PUT', '/v1/tags/tag_e2e_1', { name: 'Trip 2027', color: 'c4' });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false });
    const clash = await api('PUT', '/v1/tags/tag_e2e_2', { name: 'trip 2027', color: 'c5' });
    expect(clash.status).toBe(409);
    expect(clash.body).toMatchObject({ error: 'tag_exists' });
    expect((await api('PUT', '/v1/tags/tag_e2e_1', { name: 'Trip', color: 'c6' })).status).toBe(
      200,
    );
    const mine = (await selectAll(db, tagsTable)).filter((t) => t.id.startsWith('tag_e2e'));
    expect(mine).toEqual([{ id: 'tag_e2e_1', name: 'Trip', color: 'c6' }]);
  });

  it.each([
    ['an empty name', { name: '  ', color: 'c1' }],
    ['a long name', { name: 'x'.repeat(41), color: 'c1' }],
    ['an unknown colour', { name: 'Ok', color: 'blue' }],
    ['an extra field', { name: 'Ok', color: 'c1', id: 'x' }],
  ])('refuses %s', async (_what, body) => {
    const before = await selectAll(db, tagsTable);
    const res = await client().api('PUT', '/v1/tags/tag_bad', body);
    expect(res.status).toBe(400);
    expect(await selectAll(db, tagsTable)).toEqual(before);
  });
});
