import { z } from 'zod';
import {
  COLOR_SLOTS,
  type Category,
  type CategoryGroup,
  type CategoryIcon,
  type ColorSlot,
} from '@manaclaude/shared';
import { insertStatement, selectAll, selectOne, updateStatement } from '../db/table';
import { categoriesTable, categoryGroupsTable } from '../db/tables';
import { badRequest, conflict, notFound } from '../util/errors';
import { newId } from '../util/ids';
import { writeLink as guardedBatch, LinkWriteChanged } from '../link/writes';

// The shared CategoryIcon union has no runtime list.
export const CATEGORY_ICONS = [
  'home',
  'utensils',
  'shopping-cart',
  'coffee',
  'car',
  'fuel',
  'bus',
  'plane',
  'heart-pulse',
  'pill',
  'film',
  'music',
  'gamepad',
  'zap',
  'wifi',
  'phone',
  'gift',
  'book',
  'graduation-cap',
  'briefcase',
  'banknote',
  'trending-up',
  'percent',
  'landmark',
  'piggy-bank',
  'repeat',
  'credit-card',
  'shield',
  'shopping-bag',
  'shirt',
  'scissors',
  'dumbbell',
  'paw-print',
  'baby',
  'wrench',
  'receipt',
  'globe',
  'tag',
  'sparkles',
  'circle',
] as const satisfies readonly CategoryIcon[];
const name = z.string().trim().min(1).max(60);
const id = z.string().min(1).max(100);
const order = z.number().int().min(0).max(1_000_000);
const kind = z.enum(['expense', 'income', 'transfer']);
const fields = z
  .object({
    name,
    kind,
    groupId: id,
    order,
    icon: z.enum(CATEGORY_ICONS),
    color: z.enum(COLOR_SLOTS as [ColorSlot, ...ColorSlot[]]),
    excludeFromBudget: z.boolean(),
    archived: z.boolean(),
  })
  .strict();
export const categoryCreate = fields.omit({ archived: true }).extend({
  order: order.default(999),
  icon: fields.shape.icon.default('circle'),
  color: fields.shape.color.default('c1'),
  excludeFromBudget: z.boolean().default(false),
});
export const categoryEdit = fields.partial().refine((v) => Object.keys(v).length > 0);
export const groupCreate = z.object({ name, kind, order: order.default(999) }).strict();
export const groupEdit = z
  .object({ name, order })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0);
export const orderSchema = z
  .object({
    ids: z
      .array(id)
      .min(1)
      .max(2000)
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .strict();

const used = `EXISTS(SELECT 1 FROM transactions WHERE category_id=?1)
 OR EXISTS(SELECT 1 FROM budgets WHERE category_id=?1)
 OR EXISTS(SELECT 1 FROM recurring_items WHERE category_id=?1)
 OR EXISTS(SELECT 1 FROM merchants WHERE default_category_id=?1)
 OR EXISTS(SELECT 1 FROM ai_examples WHERE category_id=?1)
 OR EXISTS(SELECT 1 FROM receipts, json_each(line_items) item WHERE json_extract(item.value,'$.categoryId')=?1)
 OR EXISTS(SELECT 1 FROM rules, json_tree(conditions) t WHERE t.atom=?1)
 OR EXISTS(SELECT 1 FROM rules, json_tree(actions) t WHERE t.atom=?1)`;

// Check the same ordered inventory again inside the batch. This also protects
// duplicate checks for Unicode names, for which SQLite lower() is insufficient.
const inventory = `SELECT json_array(
 (SELECT json_group_array(json_array(id,name,kind,"order")) FROM (SELECT * FROM category_groups ORDER BY id)),
 (SELECT json_group_array(json_array(id,name,kind,group_id,"order",icon,color,archived,exclude_from_budget)) FROM (SELECT * FROM categories ORDER BY id)))`;
async function edit(db: D1Database) {
  const version = await db.prepare(inventory + ' AS state').first<string>('state');
  return async (statement: D1PreparedStatement, unusedId?: string) => {
    const checks = [{ sql: '(' + inventory + ')=?', params: [version] }];
    if (unusedId)
      checks.push({ sql: 'NOT (' + used.replaceAll('?1', '?2') + ')', params: [unusedId] });
    try {
      await guardedBatch(db, checks, [statement]);
    } catch (e) {
      if (!(e instanceof LinkWriteChanged)) throw e;
      throw conflict(
        'The list changed or the category is in use. Refresh before editing.',
        'category_conflict',
      );
    }
  };
}
const fold = (text: string) => text.trim().normalize('NFC').toLowerCase();

export async function saveGroup(db: D1Database, changes: Partial<CategoryGroup>, groupId?: string) {
  const write = await edit(db);
  const groups = await selectAll(db, categoryGroupsTable);
  const previous = groups.find((g) => g.id === groupId);
  if (groupId && !previous) throw notFound('Group not found.');
  const group = { ...previous, ...changes, id: groupId ?? newId('grp') };
  if (!group.name || !group.kind || group.order === undefined)
    throw badRequest('Incomplete group.');
  if (
    groups.some(
      (g) => g.id !== group.id && g.kind === group.kind && fold(g.name) === fold(group.name!),
    )
  )
    throw conflict('Choose a distinct group name.', 'duplicate_group');
  await write(
    previous
      ? updateStatement(db, categoryGroupsTable, { id: group.id }, changes)
      : insertStatement(db, categoryGroupsTable, {
          id: group.id,
          name: group.name,
          kind: group.kind,
          order: group.order,
        }),
  );
  return group;
}

export async function saveCategory(
  db: D1Database,
  changes: Partial<Category>,
  categoryId?: string,
) {
  const write = await edit(db);
  const previous = categoryId ? await selectOne(db, categoriesTable, 'id=?', [categoryId]) : null;
  if (categoryId && !previous) throw notFound('Category not found.');
  const candidate = { archived: false, ...previous, ...changes, id: categoryId ?? newId('cat') };
  const parsed = fields.extend({ id }).safeParse(candidate);
  if (!parsed.success) throw badRequest('Check the category fields.', 'invalid_body');
  const category = parsed.data;
  const group = await selectOne(db, categoryGroupsTable, 'id=?', [category.groupId]);
  if (!group || category.kind !== group.kind)
    throw badRequest('Choose a group of the same kind.', 'invalid_category_group');
  const peers = await selectAll(db, categoriesTable, 'group_id=?', [category.groupId]);
  if (peers.some((c) => c.id !== category.id && fold(c.name) === fold(category.name)))
    throw conflict('Choose a distinct name in this group.', 'duplicate_category');
  const changingKind = previous && previous.kind !== category.kind;
  await write(
    previous
      ? updateStatement(db, categoriesTable, { id: category.id }, changes)
      : insertStatement(db, categoriesTable, category),
    changingKind ? category.id : undefined,
  );
  return category;
}

export async function removeCategoryOrGroup(
  db: D1Database,
  table: 'categories' | 'category_groups',
  rowId: string,
) {
  const category = table === 'categories';
  const free = category
    ? 'NOT (' + used + ') AND (SELECT count(*) FROM categories)>1'
    : 'NOT EXISTS(SELECT 1 FROM categories WHERE group_id=?1)';
  const row = await db
    .prepare('DELETE FROM ' + table + ' WHERE id=?1 AND ' + free + ' RETURNING id')
    .bind(rowId)
    .first();
  if (row) return { deleted: true };
  if (
    !(await db
      .prepare('SELECT 1 FROM ' + table + ' WHERE id=?')
      .bind(rowId)
      .first())
  )
    throw notFound('Item not found.');
  throw conflict(
    category
      ? 'Keep at least one category. Archive or merge a category that is in use.'
      : 'Move categories before deleting their group.',
    category ? 'category_in_use' : 'group_in_use',
  );
}

export async function reorder(
  db: D1Database,
  table: 'categories' | 'category_groups',
  ids: string[],
  groupId?: string,
) {
  // Both the count and membership must match. Stale or partial lists update nothing.
  const scope = groupId ? 'group_id=?2' : '1';
  const result = await db
    .prepare(
      `UPDATE ${table} SET "order"=j.key FROM json_each(?1) j
 WHERE ${table}.id=j.value AND ${scope} AND (SELECT count(*) FROM ${table} WHERE ${scope})=json_array_length(?1)
 AND (SELECT count(*) FROM ${table} WHERE ${scope} AND id IN(SELECT value FROM json_each(?1)))=json_array_length(?1)`,
    )
    .bind(JSON.stringify(ids), ...(groupId ? [groupId] : []))
    .run();
  if (result.meta.changes !== ids.length)
    throw conflict('Send every ID in this list exactly once.', 'list_changed');
  return { ids };
}
