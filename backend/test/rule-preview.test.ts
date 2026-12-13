import type { Rule } from '@manaclaude/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { selectAll } from '../src/db/table';
import { rulesTable } from '../src/db/tables';
import { historySnapshot } from '../src/history/store';
import { editTransaction } from '../src/services/edits';
import { type previewRule, type RuleInput, saveRule } from '../src/services/rules';
import { addAccount, addTxn, allTxns, db, freshDb } from './helpers';
import { beforeBatch } from './history-fixtures';
import { client } from './worker';

beforeEach(freshDb);
const { api } = client();
const url = '/v1/rules';
const rules = () => selectAll(db, rulesTable);
const input: RuleInput = {
  name: 'Cafe rule',
  enabled: true,
  priority: 100,
  match: 'all',
  conditions: [{ field: 'rawName', op: 'contains', value: 'Cafe' }],
  actions: [{ type: 'set_category', categoryId: 'cat_dining' }],
};
const purchase = { date: '2026-10-01', rawName: 'Invented Cafe', amount: -500 };
const preview = (draft: object = input, id?: string) =>
  api<Awaited<ReturnType<typeof previewRule>>>(
    'POST',
    url + (id ? '/' + id : '') + '/preview',
    draft,
  );

describe('rule changes on existing transactions', () => {
  it('previews without writing, distinguishes other rules and saves exactly the previewed edits', async () => {
    const a = await addAccount({ type: 'checking' });
    const target = await addTxn(a, purchase);
    const other = await addTxn(a, { ...purchase, rawName: 'Books' });
    await addTxn(a, { ...purchase, userEditedFields: ['categoryId'] });
    await addTxn(a, { ...purchase, isSplitParent: true });
    await api('POST', url + '?apply=false', {
      ...input,
      conditions: [{ field: 'rawName', op: 'equals', value: 'Books' }],
      actions: [{ type: 'add_tag', tagId: 'tag_tax' }],
    });
    const before = await allTxns();
    const revision = await historySnapshot(db);
    const { status, body } = await preview();
    expect(status).toBe(200);
    expect(body).toMatchObject({ changed: 2, changedByRule: 1 });
    expect(body.samples[0]?.transactionId).toBe(target.id);
    expect(body.samples.find((s) => s.transactionId === target.id)).toMatchObject({
      before: { categoryId: null },
      after: { categoryId: 'cat_dining', categorySource: 'rule' },
      changedByRule: true,
    });
    expect(body.samples.find((s) => s.transactionId === other.id)).toMatchObject({
      after: { tagIds: ['tag_tax'] },
      changedByRule: false,
    });
    expect(await historySnapshot(db)).toBe(revision);
    expect(await allTxns()).toEqual(before);
    expect(await rules()).toHaveLength(1);
    const save = await api('POST', url, { ...input, previewToken: body.previewToken });
    expect(save).toMatchObject({ status: 201, body: { applied: 2 } });
    const rows = await allTxns();
    for (const sample of body.samples)
      expect(rows.find((t) => t.id === sample.transactionId)).toMatchObject(sample.after);
    expect((await api('POST', url + '/run')).body).toEqual({ changed: 0 });
  });

  it('replaces the old version in a dry run, respects priority, and allows saving for future rows only', async () => {
    await addTxn(await addAccount({ type: 'checking' }), purchase);
    const {
      body: { rule },
    } = await api<{ rule: Rule }>('POST', url + '?apply=false', input);
    const edit = {
      ...input,
      priority: 200,
      actions: [{ type: 'set_category', categoryId: 'cat_gifts' }],
    };
    expect((await preview(edit)).body).toMatchObject({ changed: 1, changedByRule: 0 });
    const { body } = await preview(edit, rule.id);
    expect(body).toMatchObject({
      changed: 1,
      changedByRule: 1,
      samples: [{ after: { categoryId: 'cat_gifts' } }],
    });
    expect(await rules()).toEqual([rule]);
    expect((await preview({ ...input, enabled: false }, rule.id)).body.changed).toBe(0);
    expect((await preview(input, 'missing')).status).toBe(404);
    expect(
      await api('PUT', url + '/' + rule.id + '?apply=false', {
        ...edit,
        previewToken: body.previewToken,
      }),
    ).toMatchObject({ status: 200, body: { applied: 0 } });
    expect(await allTxns()).toMatchObject([{ categoryId: null }]);
    expect((await api('POST', url + '/run')).body).toEqual({ changed: 1 });
    expect(await allTxns()).toMatchObject([{ categoryId: 'cat_gifts' }]);
  });

  it('rejects stale confirmations from changed drafts, activity, rules and concurrent edits', async () => {
    const a = await addAccount({ type: 'checking' });
    const t = await addTxn(a, purchase);
    const token = (await preview()).body.previewToken;
    const save = (previewToken: string, changes: object = {}) =>
      api('POST', url, { ...input, ...changes, previewToken });
    expect((await save(token, { name: 'Other' })).status).toBe(409);
    await addTxn(a, purchase);
    expect((await save(token)).status).toBe(409);
    const next = (await preview()).body.previewToken;
    await api('POST', url + '?apply=false', { ...input, enabled: false });
    expect((await save(next)).status).toBe(409);
    const current = (await preview()).body.previewToken;
    const raced = beforeBatch(() => editTransaction(db, t.id, { name: 'New name' }));
    await expect(
      saveRule(raced, input, { apply: true, previewToken: current }),
    ).rejects.toMatchObject({ code: 'rule_preview_changed' });
    expect(await rules()).toHaveLength(1);
    expect((await allTxns()).every((row) => row.categoryId === null)).toBe(true);
  });

  it('bounds examples and ignores linked kinds without losing other changes', async () => {
    const a = await addAccount({ type: 'checking' });
    for (let i = 0; i < 12; i++)
      await addTxn(a, { ...purchase, transferLinkId: 'link', kind: 'card_payment' });
    const draft = {
      ...input,
      actions: [{ type: 'set_kind', kind: 'regular' }, { type: 'mark_reviewed' }],
    };
    const { body } = await preview(draft);
    expect(body.changed).toBe(12);
    expect(body.samples).toHaveLength(10);
    expect(body.samples[0]?.after).toEqual({ reviewed: true });
    expect(
      (await api('POST', url, { ...draft, previewToken: body.previewToken })).body,
    ).toMatchObject({ applied: 12 });
    expect((await allTxns()).every((row) => row.kind === 'card_payment' && row.reviewed)).toBe(
      true,
    );
  });
});

describe('learned rule ownership', () => {
  it('continues learning until a manual edit, including a disable, then keeps the user choice and new examples', async () => {
    const a = await addAccount({ type: 'checking' });
    const correct = async (categoryId: string) => {
      const t = await addTxn(a, purchase);
      await editTransaction(db, t.id, { categoryId });
    };
    await correct('cat_gifts');
    await correct('cat_dining');
    const learned = (await rules())[0]!;
    expect(learned).toMatchObject({ source: 'learned', actions: input.actions });
    const {
      body: { rule },
    } = await api<{ rule: Rule }>('PUT', url + '/' + learned.id, {
      ...input,
      name: 'Mine',
      enabled: false,
    });
    expect(rule).toMatchObject({ id: learned.id, source: 'user', enabled: false });
    await correct('cat_gifts');
    expect(await rules()).toEqual([rule]);
    expect(await db.prepare('SELECT count(*) AS n FROM ai_examples').first('n')).toBe(3);
  });

  it('protects edits from previous releases and a manual save racing a new correction', async () => {
    const a = await addAccount({ type: 'checking' });
    const first = await addTxn(a, purchase);
    await editTransaction(db, first.id, { categoryId: 'cat_gifts' });
    await db.prepare("UPDATE rules SET name='Custom',updated_at='2026-10-15T00:00:00Z'").run();
    const legacy = (await rules())[0]!;
    const second = await addTxn(a, purchase);
    await editTransaction(db, second.id, { categoryId: 'cat_dining' });
    expect(await rules()).toEqual([legacy]);
    const third = await addTxn(a, purchase);
    const raced = beforeBatch(() => saveRule(db, input, { id: legacy.id, apply: false }));
    await editTransaction(raced, third.id, { categoryId: 'cat_gifts' });
    expect(await rules()).toMatchObject([
      { name: input.name, source: 'user', actions: input.actions },
    ]);
  });
});
