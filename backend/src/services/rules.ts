import {
  applyRules,
  type Id,
  type Rule,
  type Transaction,
  type UserEditableField,
} from '@manaclaude/shared';
import { bulkUpdateSpecs, toStatement, type RowUpdate } from '../db/bulk';
import { insertStatement, selectAll, updateStatement } from '../db/table';
import { rulesTable, transactionsTable } from '../db/tables';
import { tokenFor } from '../history/store';
import { ApiError, conflict, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { guardedWrite } from './account-writes';

export type RuleInput = Pick<
  Rule,
  'name' | 'enabled' | 'priority' | 'match' | 'conditions' | 'actions'
>;

const fields = [
  'categoryId',
  'categorySource',
  'aiCategoryConfidence',
  'name',
  'kind',
  'tagIds',
  'reviewed',
  'excluded',
] as const;
type Values = Partial<Pick<Transaction, (typeof fields)[number]>>;
interface ChangeSample {
  transactionId: Id;
  before: Values;
  after: Values;
  changedByRule: boolean;
}

// The history revision covers every transaction writer. Include all rules, even
// disabled ones, so an intervening edit cannot change precedence or be lost.
const stateSql = `SELECT json_array(revision, (SELECT json_group_array(
  json_array(id,name,enabled,priority,match,conditions,actions,source,created_at,updated_at))
  FROM (SELECT * FROM rules ORDER BY id))) AS state FROM history_revision WHERE id = ?1`;

const stale = () =>
  conflict('Rules or history changed. Preview again before saving.', 'rule_preview_changed');

async function snapshot(db: D1Database) {
  const state = await db.prepare(stateSql).bind('1').first<string>('state');
  if (!state) throw stale();
  const rules = await selectAll(db, rulesTable);
  return { state, rules };
}

async function commit(db: D1Database, state: string, writes: D1PreparedStatement[]) {
  if (!writes.length) return;
  try {
    await guardedWrite(db, [{ sql: stateSql, id: '1', state }], writes);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'account_changed') throw stale();
    throw error;
  }
}

/** A preview and a save use the same ordering, field protection and change calculation. */
async function plan(
  db: D1Database,
  rules: Rule[],
  options: { previewId?: Id; transactionIds?: Id[] } = {},
) {
  const { previewId: draftId, transactionIds } = options;
  const updates: RowUpdate<Transaction>[] = [];
  const draftSamples: ChangeSample[] = [];
  const otherSamples: ChangeSample[] = [];
  let total = 0;
  let changedByRule = 0;
  if (rules.some((r) => r.enabled)) {
    const txns = await selectAll(
      db,
      transactionsTable,
      'is_split_parent = 0' + (transactionIds ? ' AND id IN (SELECT value FROM json_each(?))' : ''),
      transactionIds ? [JSON.stringify(transactionIds)] : [],
      'id',
    );
    for (const txn of txns) {
      // An active transfer owns its classification, including older imported links.
      // A part of a purchase has the category picked for that part, not the shop's.
      const kept: UserEditableField[] = [
        ...(txn.transferLinkId ? (['kind'] as const) : []),
        ...(txn.splitParentId && txn.categoryId ? (['categoryId'] as const) : []),
      ];
      const input: Transaction = kept.length
        ? { ...txn, userEditedFields: [...new Set([...txn.userEditedFields, ...kept])] }
        : txn;
      const { transaction, appliedRuleIds } = applyRules(input, rules);
      const changed = fields.filter(
        (k) => JSON.stringify(txn[k]) !== JSON.stringify(transaction[k]),
      );
      if (!changed.length) continue;
      total++;
      const values = (row: Transaction): Values =>
        Object.fromEntries(changed.map((k) => [k, row[k]]));
      if (draftId === undefined) {
        updates.push({ key: { id: txn.id }, changes: values(transaction) });
        continue;
      }
      const byDraft = appliedRuleIds.includes(draftId);
      if (byDraft) changedByRule++;
      const samples = byDraft ? draftSamples : otherSamples;
      if (samples.length < 10)
        samples.push({
          transactionId: txn.id,
          before: values(txn),
          after: values(transaction),
          changedByRule: byDraft,
        });
    }
  }
  const samples = [...draftSamples, ...otherSamples].slice(0, 10);
  return { updates, preview: { changed: total, changedByRule, samples } };
}

function statements(db: D1Database, updates: RowUpdate<Transaction>[], now: string) {
  for (const update of updates) update.changes.updatedAt = now;
  return bulkUpdateSpecs(transactionsTable, updates).map((spec) => toStatement(db, spec));
}

async function draft(db: D1Database, input: RuleInput, id?: Id) {
  const { state, rules } = await snapshot(db);
  const existing = id ? rules.find((r) => r.id === id) : undefined;
  if (id && !existing) throw notFound('Rule not found.');
  const previewToken = await tokenFor([state, id ?? null, input]);
  const now = nowIso();
  // Equal priorities sort by ID. Keep the prospective ID stable through confirmation.
  const rule: Rule = {
    ...input,
    id: existing?.id ?? 'rule_' + previewToken.slice(0, 32),
    source: 'user',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  return { rule, state, previewToken, rules: [...rules.filter((r) => r.id !== id), rule] };
}

export async function previewRule(db: D1Database, input: RuleInput, id?: Id) {
  const { rule, rules, previewToken } = await draft(db, input, id);
  const { preview } = await plan(db, rules, { previewId: rule.id });
  return { ...preview, previewToken };
}

export async function saveRule(
  db: D1Database,
  input: RuleInput,
  options: { id?: Id; apply: boolean; previewToken?: string },
) {
  const { rule, rules, state, previewToken } = await draft(db, input, options.id);
  if (options.previewToken !== undefined && options.previewToken !== previewToken) throw stale();
  const updates = options.apply ? (await plan(db, rules)).updates : [];
  await commit(db, state, [
    options.id
      ? updateStatement(db, rulesTable, { id: rule.id }, rule)
      : insertStatement(db, rulesTable, rule),
    ...statements(db, updates, rule.updatedAt),
  ]);
  return { rule, applied: updates.length };
}

/** Applies every enabled rule to the given transactions and saves the changes. */
export async function runRules(db: D1Database, transactionIds?: Id[]): Promise<number> {
  const { state, rules } = await snapshot(db);
  const { updates } = await plan(db, rules, { transactionIds });
  await commit(db, state, statements(db, updates, nowIso()));
  return updates.length;
}
