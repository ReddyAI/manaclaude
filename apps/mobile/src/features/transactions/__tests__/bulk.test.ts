import type { FinanceDataset, Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { getBackendStatus } from '../../../data/backend/status';
import { resetBackendForTests } from '../../../data/backend/sync';
import { buildLookups } from '../../../data/selectors';
import { getFinance, setFinance } from '../../../data/store';
import { editMany, setCategory } from '../actions';
import { bulkPatch, planBulk, skippedText, tagCounts, type BulkChange } from '../bulk';
import { applySplit } from '../receiptSplit';
import { resetFinance, txnById } from './helpers';
import { goLive } from './live';

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

const plain = (data: FinanceDataset, count: number): Transaction[] =>
  data.transactions
    .filter(
      (t) =>
        t.kind === 'regular' &&
        t.amount < -100 &&
        !t.pending &&
        !t.isSplitParent &&
        !t.splitParentId &&
        !t.transferLinkId,
    )
    .slice(0, count);

describe('what one change means for each transaction', () => {
  const data = createSampleData();
  const lookups = buildLookups(data);
  const [a] = plain(data, 1) as [Transaction];
  const linked = data.transactions.find((t) => {
    const link = t.transferLinkId ? lookups.linksById.get(t.transferLinkId) : undefined;
    return link && ['auto', 'confirmed'].includes(link.status);
  })!;
  const patch = (t: Transaction, change: BulkChange) => bulkPatch(t, change, lookups);

  it('a category also marks it reviewed, and does not fit a linked transfer', () => {
    expect(patch(a, { type: 'category', categoryId: 'cat_x' })).toEqual({
      categoryId: 'cat_x',
      reviewed: true,
    });
    expect(patch(linked, { type: 'category', categoryId: 'cat_x' })).toBeNull();
    // Agreeing with a guess makes it the person's own choice.
    expect(
      patch({ ...a, categorySource: 'ai' }, { type: 'category', categoryId: a.categoryId! }),
    ).toEqual({ categoryId: a.categoryId, reviewed: true });
    expect(
      patch({ ...a, categorySource: 'user' }, { type: 'category', categoryId: a.categoryId! }),
    ).toEqual({});
  });

  it('tags are added and taken off without touching the others', () => {
    const t = { ...a, tagIds: ['one', 'two'] };
    expect(patch(t, { type: 'tags', add: ['three', 'one'], remove: ['two'] })).toEqual({
      tagIds: ['one', 'three'],
    });
    expect(patch(t, { type: 'tags', add: ['one'], remove: ['nine'] })).toEqual({});
  });

  it('a split takes only "reviewed"; its parts carry the rest', () => {
    const split = { ...a, isSplitParent: true, reviewed: false };
    expect(patch(split, { type: 'tags', add: ['x'], remove: [] })).toBeNull();
    expect(patch(split, { type: 'excluded', excluded: true })).toBeNull();
    expect(patch(split, { type: 'reviewed' })).toEqual({ reviewed: true });
  });

  it('counts what it leaves alone and says so', () => {
    const plan = planBulk([a, linked], { type: 'kind', kind: 'transfer' }, lookups);
    expect([...plan.patches]).toEqual([[a.id, { kind: 'transfer' }]]);
    expect(plan.skipped).toBe(1);
    expect(skippedText(1, 'kind')).toBe('1 linked transfer or split stayed as it was.');
    expect(skippedText(2, 'tags')).toBe('2 splits stayed as they were.');
    expect(skippedText(0, 'tags')).toBeNull();
  });

  it('counts how many carry each tag', () => {
    const counts = tagCounts([
      { ...a, tagIds: ['x', 'y'] },
      { ...a, tagIds: ['x'] },
    ]);
    expect([...counts]).toEqual([
      ['x', 2],
      ['y', 1],
    ]);
  });
});

describe('saving one change for many', () => {
  it('changes them all on the screen without a backend', async () => {
    const data = resetFinance();
    const list = plain(data, 3);
    const change: BulkChange = { type: 'excluded', excluded: true };
    const result = await editMany(planBulk(list, change, buildLookups(data)), change);
    expect(result).toEqual({ saved: 3, failed: 0 });
    for (const t of list)
      expect(txnById(getFinance(), t.id)).toMatchObject({
        excluded: true,
        userEditedFields: expect.arrayContaining(['excluded']),
      });
  });

  it('sends one PATCH each, and puts back only the one that failed', async () => {
    const data = createSampleData();
    const [first, second] = plain(data, 2) as [Transaction, Transaction];
    const change: BulkChange = { type: 'category', categoryId: data.categories[0]!.id };
    backend = await goLive(data, {
      [`PATCH /v1/transactions/${first.id}`]: (call) =>
        json(200, {
          transaction: { ...first, ...(call.body as object), updatedAt: '2026-12-25T00:00:00Z' },
        }),
      [`PATCH /v1/transactions/${second.id}`]: () =>
        json(500, { error: 'internal', message: 'Try again.' }),
    });
    const plan = planBulk([first, second], change, buildLookups(getFinance()));
    expect(await editMany(plan, change)).toEqual({ saved: 1, failed: 1 });
    expect(txnById(getFinance(), first.id)).toMatchObject({
      categoryId: change.categoryId,
      reviewed: true,
    });
    expect(txnById(getFinance(), second.id)).toEqual(second);
    expect(getBackendStatus().error).toMatch(/^Not saved \(category of 1 transaction\)/);
  });
});

describe('correcting a category', () => {
  it('sends "reviewed" with it, so the answer does not put it back in the queue', async () => {
    const data = createSampleData();
    const t = { ...plain(data, 1)[0]!, reviewed: false, reviewedAt: null };
    const live = { ...data, transactions: data.transactions.map((x) => (x.id === t.id ? t : x)) };
    backend = await goLive(live, {
      [`PATCH /v1/transactions/${t.id}`]: (call) =>
        json(200, { transaction: { ...t, ...(call.body as object) } }),
    });
    const categoryId = data.categories.find((c) => c.id !== t.categoryId)!.id;
    setCategory(t.id, categoryId);
    expect(txnById(getFinance(), t.id)).toMatchObject({ categoryId, reviewed: true });
    await settle();
    expect(backend.sent(`PATCH /v1/transactions/${t.id}`)[0]?.body).toEqual({
      categoryId,
      reviewed: true,
    });
    expect(txnById(getFinance(), t.id)).toMatchObject({ categoryId, reviewed: true });
  });
});

it('a split made in the app can still be marked reviewed with the rest', () => {
  const data = createSampleData();
  const t = plain(data, 1)[0]!;
  const split = applySplit(
    data,
    t.id,
    [
      { amount: t.amount + 50, categoryId: null },
      { amount: -50, categoryId: null },
    ],
    'k',
    '2026-12-25T00:00:00Z',
  ).data;
  const whole = { ...txnById(split, t.id), reviewed: false };
  expect(planBulk([whole], { type: 'reviewed' }, buildLookups(split)).patches.size).toBe(1);
});
