import { beforeEach, describe, expect, it } from 'vitest';
import type { Rule } from '@manaclaude/shared';
import { insertStatement, selectAll, selectOne } from '../src/db/table';
import { categoriesTable, rulesTable, tagsTable, transactionsTable } from '../src/db/tables';
import { getSettings } from '../src/services/settings';
import { addAccount, addTxn, db, freshDb } from './helpers';
import { client } from './worker';

/** Merging categories, and deleting or merging tags. Invented data only. */

beforeEach(freshDb);

const NOW = '2026-11-01T00:00:00.000Z';
const rule = (id: string, patch: Partial<Rule>): Rule => ({
  id,
  name: `Invented rule ${id}`,
  enabled: true,
  priority: 100,
  match: 'all',
  conditions: [],
  actions: [],
  source: 'user',
  createdAt: NOW,
  updatedAt: NOW,
  ...patch,
});
const budget = (category: string, month: string, amount: number, currency = 'USD') =>
  db
    .prepare(
      'INSERT INTO budgets (id, category_id, month, amount, currency, rollover, flex_type) VALUES (?, ?, ?, ?, ?, 0, NULL)',
    )
    .bind(`bud_${month}_${category}`, category, month, amount, currency)
    .run();
const budgets = async () =>
  (
    await db
      .prepare(
        'SELECT id, category_id, month, amount, currency FROM budgets ORDER BY month, category_id',
      )
      .all()
  ).results;

describe('merging a category', () => {
  it('keeps what a card gives back on it', async () => {
    const rates = (...list: [string, string][]) => ({
      rates: list.map(([categoryId, percent]) => ({ categoryId, percent })),
      rest: '1',
      since: '2026-01-01',
    });
    const { api } = client();
    await api('PATCH', '/v1/settings', {
      cardRewards: {
        one: rates(['cat_coffee', '4']),
        both: rates(['cat_coffee', '4'], ['cat_dining', '2']),
        neither: rates(['cat_groceries', '3']),
      },
    });
    expect(
      (await api('POST', '/v1/categories/cat_coffee/merge', { into: 'cat_dining' })).status,
    ).toBe(200);
    expect((await getSettings(db)).cardRewards).toEqual({
      one: rates(['cat_dining', '4']),
      both: rates(['cat_dining', '2']),
      neither: rates(['cat_groceries', '3']),
    });
  });

  it('moves everything that points at it, adds up budgets, then deletes it', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const t1 = await addTxn(card, { date: '2026-10-02', amount: -450, categoryId: 'cat_coffee' });
    const t2 = await addTxn(card, { date: '2026-10-03', amount: -900, categoryId: 'cat_dining' });
    await budget('cat_coffee', '2026-10', 5_000);
    await budget('cat_dining', '2026-10', 20_000);
    await budget('cat_coffee', '2026-11', 6_000);
    await budget('cat_coffee', '2026-12', 7_000, 'INR');
    await budget('cat_dining', '2026-12', 9_000);
    await insertStatement(
      db,
      rulesTable,
      rule('rule_a', {
        conditions: [{ field: 'categoryId', op: 'in', value: ['cat_coffee', 'cat_dining'] }],
        actions: [{ type: 'set_category', categoryId: 'cat_coffee' }],
      }),
    ).run();
    await insertStatement(
      db,
      rulesTable,
      rule('rule_b', { actions: [{ type: 'mark_reviewed' }] }),
    ).run();
    await db
      .prepare(
        "INSERT INTO recurring_items (id, name, merchant_id, category_id, account_id, kind, frequency, expected_amount, currency, is_variable, last_date, next_due_date, status, decision, price_history, detected_by, ai_confidence) VALUES ('rec_1', 'Invented beans', NULL, 'cat_coffee', NULL, 'subscription', 'monthly', -1500, 'USD', 0, NULL, NULL, 'active', NULL, '[]', 'user', NULL)",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO merchants (id, name, default_category_id, aliases) VALUES ('mer_1', 'Invented Cafe', 'cat_coffee', '[]')",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO ai_examples (id, normalized_name, raw_name, amount, currency, category_id, created_at) VALUES ('ex_1', 'invented cafe', 'INVENTED CAFE', -450, 'USD', 'cat_coffee', ?)",
      )
      .bind(NOW)
      .run();
    await db
      .prepare(
        "INSERT INTO receipts (id, r2_key, line_items, status, created_at, updated_at) VALUES ('rcpt_1', 'receipts/x', ?, 'parsed', ?, ?)",
      )
      .bind(
        JSON.stringify([
          {
            id: 'li_1',
            description: 'Latte',
            quantity: null,
            amount: 450,
            categoryId: 'cat_coffee',
          },
          {
            id: 'li_2',
            description: 'Bread',
            quantity: null,
            amount: 300,
            categoryId: 'cat_groceries',
          },
        ]),
        NOW,
        NOW,
      )
      .run();

    const res = await client().api('POST', '/v1/categories/cat_coffee/merge', {
      into: 'cat_dining',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      merged: true,
      transactions: 1,
      budgets: 3,
      budgetsDropped: 1,
      rules: 1,
      recurring: 1,
      receipts: 1,
    });

    const txns = await selectAll(db, transactionsTable);
    expect(txns.find((t) => t.id === t1.id)?.categoryId).toBe('cat_dining');
    expect(txns.find((t) => t.id === t2.id)?.categoryId).toBe('cat_dining');
    expect(await budgets()).toEqual([
      {
        id: 'bud_2026-10_cat_dining',
        category_id: 'cat_dining',
        month: '2026-10',
        amount: 25_000,
        currency: 'USD',
      },
      {
        id: 'bud_2026-11_cat_dining',
        category_id: 'cat_dining',
        month: '2026-11',
        amount: 6_000,
        currency: 'USD',
      },
      {
        id: 'bud_2026-12_cat_dining',
        category_id: 'cat_dining',
        month: '2026-12',
        amount: 9_000,
        currency: 'USD',
      },
    ]);
    const a = await selectOne(db, rulesTable, 'id = ?', ['rule_a']);
    expect(a?.conditions).toEqual([{ field: 'categoryId', op: 'in', value: ['cat_dining'] }]);
    expect(a?.actions).toEqual([{ type: 'set_category', categoryId: 'cat_dining' }]);
    expect(await db.prepare('SELECT category_id FROM recurring_items').first('category_id')).toBe(
      'cat_dining',
    );
    expect(
      await db.prepare('SELECT default_category_id FROM merchants').first('default_category_id'),
    ).toBe('cat_dining');
    expect(await db.prepare('SELECT category_id FROM ai_examples').first('category_id')).toBe(
      'cat_dining',
    );
    const items = JSON.parse(
      (await db.prepare('SELECT line_items FROM receipts').first<string>('line_items'))!,
    ) as { categoryId: string }[];
    expect(items.map((i) => i.categoryId)).toEqual(['cat_dining', 'cat_groceries']);
    expect(await selectOne(db, categoriesTable, 'id = ?', ['cat_coffee'])).toBeNull();
  });

  it.each([
    ['itself', 'cat_coffee', 'cat_coffee', 400, 'merge_same'],
    ['a category that does not exist', 'cat_coffee', 'cat_missing', 400, 'merge_target'],
    ['one of another kind', 'cat_coffee', 'cat_paycheck', 400, 'merge_kind'],
    ['from one that does not exist', 'cat_missing', 'cat_dining', 404, 'not_found'],
  ])('refuses to merge into %s and changes nothing', async (_what, from, into, status, error) => {
    const card = await addAccount({ type: 'credit_card' });
    await addTxn(card, { date: '2026-10-02', amount: -450, categoryId: 'cat_coffee' });
    const res = await client().api('POST', `/v1/categories/${from}/merge`, { into });
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ error });
    expect(await selectOne(db, categoriesTable, 'id = ?', ['cat_coffee'])).not.toBeNull();
    expect((await selectAll(db, transactionsTable))[0]?.categoryId).toBe('cat_coffee');
  });
});

describe('deleting and merging tags', () => {
  async function setup() {
    const card = await addAccount({ type: 'credit_card' });
    const both = await addTxn(card, {
      date: '2026-10-02',
      amount: -450,
      tagIds: ['tag_india_trip', 'tag_reimbursable'],
    });
    const one = await addTxn(card, {
      date: '2026-10-03',
      amount: -900,
      tagIds: ['tag_india_trip'],
    });
    await insertStatement(
      db,
      rulesTable,
      rule('rule_only_tag', { actions: [{ type: 'add_tag', tagId: 'tag_india_trip' }] }),
    ).run();
    await insertStatement(
      db,
      rulesTable,
      rule('rule_two', {
        actions: [
          { type: 'add_tag', tagId: 'tag_india_trip' },
          { type: 'add_tag', tagId: 'tag_reimbursable' },
          { type: 'mark_reviewed' },
        ],
      }),
    ).run();
    return { both, one };
  }
  const tagsOf = async (id: string) =>
    (await selectAll(db, transactionsTable)).find((t) => t.id === id)!.tagIds;

  it('deletes a tag from every transaction and rule; a rule left with nothing is turned off', async () => {
    const { both, one } = await setup();
    const res = await client().api('DELETE', '/v1/tags/tag_india_trip');
    expect(res.body).toEqual({ deleted: true, transactions: 2, rules: 2 });
    expect(await tagsOf(both.id)).toEqual(['tag_reimbursable']);
    expect(await tagsOf(one.id)).toEqual([]);
    const onlyTag = await selectOne(db, rulesTable, 'id = ?', ['rule_only_tag']);
    expect(onlyTag).toMatchObject({ actions: [], enabled: false });
    const two = await selectOne(db, rulesTable, 'id = ?', ['rule_two']);
    expect(two).toMatchObject({
      enabled: true,
      actions: [{ type: 'add_tag', tagId: 'tag_reimbursable' }, { type: 'mark_reviewed' }],
    });
    expect(await selectOne(db, tagsTable, 'id = ?', ['tag_india_trip'])).toBeNull();
    expect((await client().api('DELETE', '/v1/tags/tag_india_trip')).body).toEqual({
      deleted: false,
      transactions: 0,
      rules: 0,
    });
  });

  it('merges a tag into another, once per transaction and rule', async () => {
    const { both, one } = await setup();
    const res = await client().api('POST', '/v1/tags/tag_india_trip/merge', {
      into: 'tag_reimbursable',
    });
    expect(res.body).toEqual({ merged: true, transactions: 2, rules: 2 });
    expect(await tagsOf(both.id)).toEqual(['tag_reimbursable']);
    expect(await tagsOf(one.id)).toEqual(['tag_reimbursable']);
    expect((await selectOne(db, rulesTable, 'id = ?', ['rule_only_tag']))?.actions).toEqual([
      { type: 'add_tag', tagId: 'tag_reimbursable' },
    ]);
    expect((await selectOne(db, rulesTable, 'id = ?', ['rule_two']))?.actions).toEqual([
      { type: 'add_tag', tagId: 'tag_reimbursable' },
      { type: 'mark_reviewed' },
    ]);
    expect(await selectOne(db, tagsTable, 'id = ?', ['tag_india_trip'])).toBeNull();
  });

  it('refuses to merge into itself or a missing tag, and 404 for a missing one', async () => {
    await setup();
    const api = client().api;
    expect((await api('POST', '/v1/tags/tag_tax/merge', { into: 'tag_tax' })).status).toBe(400);
    expect((await api('POST', '/v1/tags/tag_tax/merge', { into: 'tag_missing' })).status).toBe(400);
    expect((await api('POST', '/v1/tags/tag_missing/merge', { into: 'tag_tax' })).status).toBe(404);
    expect(await selectOne(db, tagsTable, 'id = ?', ['tag_tax'])).not.toBeNull();
  });
});
