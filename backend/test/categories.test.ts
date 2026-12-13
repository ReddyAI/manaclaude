import { beforeEach, expect, it } from 'vitest';
import { addAccount, addTxn, freshDb } from './helpers';
import { client } from './worker';
import type { Category, CategoryGroup } from '@manaclaude/shared';
beforeEach(freshDb);
const { api } = client();
const groups = '/v1/category-groups',
  cats = '/v1/categories';
const create = async (name: string, kind = 'expense') =>
  (await api<{ group: CategoryGroup }>('POST', groups, { name, kind })).body.group;
const list = async () => (await api<{ groups: CategoryGroup[] }>('GET', groups)).body.groups;
const categories = async () => (await api<{ categories: Category[] }>('GET', cats)).body.categories;
const add = async (groupId: string, name: string) =>
  (await api<{ category: Category }>('POST', cats, { groupId, name, kind: 'expense' })).body
    .category;
it('manages groups, validates moves and protects referenced categories', async () => {
  const g = await create('  Garden ');
  expect(g.name).toBe('Garden');
  expect((await api('POST', groups, { name: 'garden', kind: 'expense' })).status).toBe(409);
  const a = await add(g.id, ' Tools ');
  expect(a.name).toBe('Tools');
  expect((await api('POST', cats, { groupId: g.id, name: 'tools', kind: 'expense' })).status).toBe(
    409,
  );
  const path = cats + '/' + a.id;
  expect((await api('PATCH', path, { icon: 'anything' })).status).toBe(400);
  expect((await api('PATCH', path, { groupId: 'grp_income' })).status).toBe(400);
  expect((await api('DELETE', groups + '/' + g.id)).status).toBe(409);
  expect(
    await api('PATCH', path, { groupId: 'grp_income', kind: 'income', icon: 'gift', color: 'c4' }),
  ).toMatchObject({
    status: 200,
    body: { category: { icon: 'gift', color: 'c4', kind: 'income' } },
  });
  expect((await api('DELETE', groups + '/' + g.id)).status).toBe(200);
  await addTxn(await addAccount({ type: 'checking' }), {
    categoryId: a.id,
    amount: 100,
    date: '2026-11-03',
  });
  expect((await api('DELETE', path)).status).toBe(409);
  expect((await api('PATCH', path, { groupId: 'grp_food', kind: 'expense' })).status).toBe(409);
  expect((await api('PATCH', path, { archived: true })).status).toBe(200);
});
it('reorders complete lists atomically and allows deleting unused entries', async () => {
  const g = await create('Lessons');
  const ids = (await list()).map((r) => r.id).reverse();
  expect((await api('POST', groups + '/reorder', { ids })).status).toBe(200);
  expect((await list()).map((r) => r.id)).toEqual(ids);
  const a = await add(g.id, 'Lesson one'),
    b = await add(g.id, 'Lesson two');
  const order = groups + '/' + g.id + '/reorder';
  expect((await api('POST', order, { ids: [b.id, a.id] })).status).toBe(200);
  for (const invalid of [[a.id], [a.id, a.id], [a.id, 'cat_coffee']])
    expect((await api('POST', order, { ids: invalid })).status).toBeGreaterThanOrEqual(400);
  expect((await categories()).filter((r) => r.groupId === g.id).map((r) => r.id)).toEqual([
    b.id,
    a.id,
  ]);
  expect((await api('DELETE', cats + '/' + a.id)).status).toBe(200);
});
