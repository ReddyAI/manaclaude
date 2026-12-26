import {
  mergeCashBackRates,
  type ReceiptLineItem,
  type Rule,
  type RuleAction,
  type RuleCondition,
} from '@manaclaude/shared';
import { selectAll, selectOne } from '../db/table';
import { categoriesTable, rulesTable, tagsTable } from '../db/tables';
import { badRequest, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { changeSettings } from './settings';

/**
 * Merging one category into another, and deleting or merging tags. Every
 * write of one call goes in one D1 batch, so it happens completely or not at
 * all. Only a card's cash back rates, which are a setting, are saved just
 * before it. Counts are read before the batch and describe what it changed.
 */

const count = async (db: D1Database, sql: string, ...params: unknown[]) =>
  (await db
    .prepare(sql)
    .bind(...params)
    .first<number>('n')) ?? 0;

function renameInConditions(conditions: RuleCondition[], from: string, to: string) {
  return conditions.map((c) => {
    if (c.field !== 'categoryId') return c;
    const value = Array.isArray(c.value)
      ? [...new Set(c.value.map((v) => (v === from ? to : v)))]
      : c.value === from
        ? to
        : c.value;
    return { ...c, value };
  });
}

function sameRule(
  a: Pick<Rule, 'conditions' | 'actions'>,
  b: Pick<Rule, 'conditions' | 'actions'>,
) {
  return JSON.stringify([a.conditions, a.actions]) === JSON.stringify([b.conditions, b.actions]);
}

export interface CategoryMergeResult {
  merged: true;
  transactions: number;
  budgets: number;
  /** Budgets of the merged category dropped: the target had one that month in another currency. */
  budgetsDropped: number;
  rules: number;
  recurring: number;
  receipts: number;
}

/**
 * Moves everything that points at `fromId` to `intoId`: transactions (split
 * parts too), budgets (a month both have, in one currency, is added up),
 * rule conditions and actions, bills and subscriptions, merchants' default
 * category, the AI's learned examples, receipt line items and the cash back
 * rates of cards. Then deletes `fromId`. Both must exist, differ and be of the
 * same kind.
 */
export async function mergeCategory(
  db: D1Database,
  fromId: string,
  intoId: string,
): Promise<CategoryMergeResult> {
  if (fromId === intoId) throw badRequest('Choose another category to merge into.', 'merge_same');
  const [from, into] = await Promise.all([
    selectOne(db, categoriesTable, 'id = ?', [fromId]),
    selectOne(db, categoriesTable, 'id = ?', [intoId]),
  ]);
  if (!from) throw notFound('Category not found.');
  if (!into) throw badRequest('The category to merge into does not exist.', 'merge_target');
  if (from.kind !== into.kind)
    throw badRequest(
      `"${from.name}" is ${from.kind} and "${into.name}" is ${into.kind}; only categories of the same kind can be merged.`,
      'merge_kind',
    );

  const [transactions, budgets, budgetsDropped, recurring] = await Promise.all([
    count(db, 'SELECT count(*) AS n FROM transactions WHERE category_id = ?', fromId),
    count(db, 'SELECT count(*) AS n FROM budgets WHERE category_id = ?', fromId),
    count(
      db,
      `SELECT count(*) AS n FROM budgets s JOIN budgets t ON t.month = s.month
       WHERE s.category_id = ? AND t.category_id = ? AND t.currency <> s.currency`,
      fromId,
      intoId,
    ),
    count(db, 'SELECT count(*) AS n FROM recurring_items WHERE category_id = ?', fromId),
  ]);

  const now = nowIso();
  const rules = await selectAll(db, rulesTable);
  const changedRules = rules
    .map((r) => {
      const next = {
        ...r,
        conditions: renameInConditions(r.conditions, fromId, intoId),
        actions: r.actions.map((a): RuleAction =>
          a.type === 'set_category' && a.categoryId === fromId ? { ...a, categoryId: intoId } : a,
        ),
      };
      return sameRule(r, next) ? null : next;
    })
    .filter((r): r is Rule => r !== null);

  const receiptRows = await db
    .prepare('SELECT id, line_items FROM receipts WHERE line_items LIKE ?')
    .bind(`%${fromId}%`)
    .all<{ id: string; line_items: string }>();
  const changedReceipts = receiptRows.results
    .map((r) => {
      const items = JSON.parse(r.line_items) as ReceiptLineItem[];
      if (!items.some((i) => i.categoryId === fromId)) return null;
      const next = items.map((i) => (i.categoryId === fromId ? { ...i, categoryId: intoId } : i));
      return { id: r.id, lineItems: JSON.stringify(next) };
    })
    .filter((r): r is { id: string; lineItems: string } => r !== null);

  // Settings are one stored value, saved with a check of its own. They go first: a rate for
  // the target alone does nothing until its transactions are there, and a retry finds it done.
  await changeSettings(db, (settings) => {
    const cardRewards = mergeCashBackRates(settings.cardRewards, fromId, intoId);
    return cardRewards === settings.cardRewards ? settings : { ...settings, cardRewards };
  });
  await db.batch([
    db
      .prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?')
      .bind(intoId, fromId),
    // A month both have, in one currency: add the merged budget to the target's.
    db
      .prepare(
        `UPDATE budgets SET amount = amount + (SELECT s.amount FROM budgets s
           WHERE s.category_id = ?1 AND s.month = budgets.month AND s.currency = budgets.currency)
         WHERE category_id = ?2 AND EXISTS (SELECT 1 FROM budgets s
           WHERE s.category_id = ?1 AND s.month = budgets.month AND s.currency = budgets.currency)`,
      )
      .bind(fromId, intoId),
    // A month only the merged category has: it becomes the target's.
    db
      .prepare(
        `UPDATE budgets SET category_id = ?2, id = 'bud_' || month || '_' || ?2
         WHERE category_id = ?1 AND month NOT IN (SELECT month FROM budgets WHERE category_id = ?2)`,
      )
      .bind(fromId, intoId),
    // What is left: added up above, or another currency than the target's.
    db.prepare('DELETE FROM budgets WHERE category_id = ?').bind(fromId),
    ...changedRules.map((r) =>
      db
        .prepare('UPDATE rules SET conditions = ?, actions = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(r.conditions), JSON.stringify(r.actions), now, r.id),
    ),
    db
      .prepare('UPDATE recurring_items SET category_id = ? WHERE category_id = ?')
      .bind(intoId, fromId),
    db
      .prepare('UPDATE merchants SET default_category_id = ? WHERE default_category_id = ?')
      .bind(intoId, fromId),
    db.prepare('UPDATE ai_examples SET category_id = ? WHERE category_id = ?').bind(intoId, fromId),
    ...changedReceipts.map((r) =>
      db
        .prepare('UPDATE receipts SET line_items = ?, updated_at = ? WHERE id = ?')
        .bind(r.lineItems, now, r.id),
    ),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(fromId),
  ]);
  return {
    merged: true,
    transactions,
    budgets,
    budgetsDropped,
    rules: changedRules.length,
    recurring,
    receipts: changedReceipts.length,
  };
}

export interface TagChangeResult {
  transactions: number;
  rules: number;
}

/**
 * Deletes a tag, or merges it into another (`intoId`): its id leaves every
 * transaction's tags (replaced by the target's, once), and every rule's
 * "Add tag" action. A rule left with no action is turned off, not deleted,
 * so its conditions stay for the person to see.
 */
export async function removeTag(
  db: D1Database,
  tagId: string,
  intoId: string | null,
): Promise<TagChangeResult & { found: boolean }> {
  if (intoId === tagId) throw badRequest('Choose another tag to merge into.', 'merge_same');
  const tag = await selectOne(db, tagsTable, 'id = ?', [tagId]);
  if (!tag) return { found: false, transactions: 0, rules: 0 };
  if (intoId && !(await selectOne(db, tagsTable, 'id = ?', [intoId])))
    throw badRequest('The tag to merge into does not exist.', 'merge_target');

  const transactions = await count(
    db,
    'SELECT count(*) AS n FROM transactions WHERE EXISTS (SELECT 1 FROM json_each(tag_ids) WHERE value = ?)',
    tagId,
  );
  const now = nowIso();
  const changedRules = (await selectAll(db, rulesTable))
    .map((r) => {
      const actions: RuleAction[] = [];
      for (const a of r.actions) {
        if (a.type !== 'add_tag' || a.tagId !== tagId) actions.push(a);
        else if (intoId && !actions.some((x) => x.type === 'add_tag' && x.tagId === intoId))
          actions.push({ ...a, tagId: intoId });
      }
      const deduped = actions.filter(
        (a, i) =>
          a.type !== 'add_tag' ||
          actions.findIndex((x) => x.type === 'add_tag' && x.tagId === a.tagId) === i,
      );
      if (JSON.stringify(deduped) === JSON.stringify(r.actions)) return null;
      return { ...r, actions: deduped, enabled: deduped.length > 0 ? r.enabled : false };
    })
    .filter((r): r is Rule => r !== null);

  const retag = intoId
    ? db
        .prepare(
          `UPDATE transactions SET tag_ids = (
             SELECT json_group_array(v) FROM (
               SELECT DISTINCT CASE WHEN value = ?1 THEN ?2 ELSE value END AS v
               FROM json_each(transactions.tag_ids)))
           WHERE EXISTS (SELECT 1 FROM json_each(tag_ids) WHERE value = ?1)`,
        )
        .bind(tagId, intoId)
    : db
        .prepare(
          `UPDATE transactions SET tag_ids = (
             SELECT json_group_array(value) FROM json_each(transactions.tag_ids) WHERE value <> ?1)
           WHERE EXISTS (SELECT 1 FROM json_each(tag_ids) WHERE value = ?1)`,
        )
        .bind(tagId);

  await db.batch([
    retag,
    ...changedRules.map((r) =>
      db
        .prepare('UPDATE rules SET actions = ?, enabled = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(r.actions), r.enabled ? 1 : 0, now, r.id),
    ),
    db.prepare('DELETE FROM tags WHERE id = ?').bind(tagId),
  ]);
  return { found: true, transactions, rules: changedRules.length };
}
