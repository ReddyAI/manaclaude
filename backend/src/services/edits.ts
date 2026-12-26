import {
  fnv1a64,
  type Id,
  type Rule,
  type Transaction,
  type UserEditableField,
} from '@manaclaude/shared';
import { bulkInsertSpecs, toStatement } from '../db/bulk';
import { updateStatement } from '../db/table';
import { rulesTable, transactionsTable } from '../db/tables';
import { cleanMerchantName, merchantKey } from '../ai/merchant';
import { badRequest } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { guardedWrite, transactionForWrite } from './account-writes';
import { cashAmountEdit } from './cash-effects';
import { endMoneyBack } from './money-back-links';
import { boughtFor } from './orders';
import { tagChecks, validateTransactionDate } from './transaction-validation';

export interface TransactionPatch {
  name?: string;
  date?: string;
  amount?: number;
  categoryId?: string | null;
  merchantId?: string | null;
  kind?: Transaction['kind'];
  notes?: string | null;
  tagIds?: string[];
  excluded?: boolean;
  reviewed?: boolean;
}

const EDITABLE: UserEditableField[] = [
  'name',
  'date',
  'amount',
  'categoryId',
  'merchantId',
  'kind',
  'notes',
  'tagIds',
  'excluded',
];

/** Learned rules sort after the user's own rules. */
export const LEARNED_RULE_PRIORITY = 500;

/**
 * Saves a user's edit. Every changed field is added to userEditedFields, so
 * sync, rules and AI never change it again (check 4). A category correction
 * also teaches the categorizer: it stores an example and a learned rule for
 * that merchant.
 */
export async function editTransaction(
  db: D1Database,
  id: Id,
  patch: TransactionPatch,
  options: { learn?: boolean; now?: () => Date } = {},
): Promise<Transaction> {
  const { txn, check } = await transactionForWrite(db, id);
  const now = nowIso(options.now?.());
  if (
    txn.isSplitParent &&
    EDITABLE.some((field) => field !== 'name' && field !== 'notes' && field in patch)
  )
    throw badRequest('Change the split lines or undo the split first.', 'invalid_split');
  if (patch.date !== undefined) validateTransactionDate(patch.date, now.slice(0, 10));
  if (patch.amount !== undefined) {
    if (!Number.isSafeInteger(patch.amount) || patch.amount === 0)
      throw badRequest('Amount must be non-zero whole minor units.');
    if (txn.splitParentId) throw badRequest('Undo the split before changing the amount.');
  }
  if (txn.transferLinkId && (patch.amount !== undefined || patch.kind !== undefined))
    throw badRequest('Unlink the transfer before changing its amount or kind.');
  const checks = [check, ...(await tagChecks(db, patch.tagIds ?? []))];
  const next: Transaction = { ...txn, userEditedFields: [...txn.userEditedFields] };
  const changes: Partial<Transaction> = {};
  for (const field of EDITABLE) {
    if (!(field in patch)) continue;
    const value = (patch as Record<string, unknown>)[field];
    if (JSON.stringify(value) === JSON.stringify(txn[field])) continue;
    (changes as Record<string, unknown>)[field] = value;
    if (!next.userEditedFields.includes(field)) next.userEditedFields.push(field);
  }
  if ('categoryId' in changes) {
    changes.categorySource = 'user';
    changes.aiCategoryConfidence = null;
  }
  if ('amount' in changes && txn.originalCurrency === txn.currency) {
    changes.originalAmount = changes.amount;
  }
  if (patch.reviewed !== undefined && patch.reviewed !== txn.reviewed) {
    changes.reviewed = patch.reviewed;
    changes.reviewedAt = patch.reviewed ? now : null;
  }
  if (Object.keys(changes).length === 0) return txn;
  changes.userEditedFields = next.userEditedFields;
  changes.updatedAt = now;
  const statements = [updateStatement(db, transactionsTable, { id }, changes)];
  const corrected =
    'categoryId' in changes &&
    changes.categoryId &&
    txn.categorySource !== 'user' &&
    options.learn !== false &&
    // Part of a purchase, or one known by its items or its note, says nothing about the shop.
    !txn.splitParentId &&
    !(await boughtFor(db, [txn])).has(id);
  if (corrected) statements.push(...learnStatements(db, txn, changes.categoryId!, now));
  if (changes.amount !== undefined) {
    const cash = await cashAmountEdit(db, txn, changes.amount, now);
    if (cash) {
      checks.push(cash.check);
      statements.push(...cash.statements);
    }
  }
  if ('amount' in changes || 'date' in changes || 'excluded' in changes)
    statements.push(
      db
        .prepare(
          "DELETE FROM transfer_links WHERE status = 'suggested' AND (out_transaction_id = ?1 OR in_transaction_id = ?1)",
        )
        .bind(id),
      db
        .prepare(
          "DELETE FROM money_back WHERE status = 'suggested' AND (credit_id = ?1 OR purchase_id = ?1)",
        )
        .bind(id),
    );
  const isMoneyIn = (changes.amount ?? txn.amount) > 0;
  if (changes.amount !== undefined && txn.amount > 0 && isMoneyIn)
    statements.push(
      db
        .prepare('UPDATE money_back SET amount = ?, updated_at = ? WHERE credit_id = ?')
        .bind(changes.amount, now, id),
    );
  if (txn.amount > 0 && (!isMoneyIn || (changes.kind ?? 'regular') !== 'regular'))
    statements.push(...(await endMoneyBack(db, [id], now)));
  if (txn.amount > 0 && !isMoneyIn)
    statements.push(db.prepare('DELETE FROM money_back WHERE credit_id = ?').bind(id));
  await guardedWrite(db, checks, statements);
  return { ...txn, ...changes };
}

/** Example + learned rule for a category correction. Only untouched automatic rules may be replaced. */
function learnStatements(
  db: D1Database,
  txn: Transaction,
  categoryId: Id,
  now: string,
): D1PreparedStatement[] {
  const key = merchantKey(txn.rawName);
  if (!key) return [];
  const rule: Rule = {
    id: `rule_learned_${fnv1a64(key)}`,
    name: `${cleanMerchantName(txn.rawName)} (learned)`,
    enabled: true,
    priority: LEARNED_RULE_PRIORITY,
    match: 'all',
    conditions: [{ field: 'rawName', op: 'contains', value: cleanMerchantName(txn.rawName) }],
    actions: [{ type: 'set_category', categoryId }],
    source: 'learned',
    createdAt: now,
    updatedAt: now,
  };
  // Older clients left source='learned' on edits but changed updated_at.
  // Check ownership in the write itself so a concurrent manual save always wins.
  const upsert = bulkInsertSpecs(rulesTable, [rule], 'upsert')[0]!;
  upsert.sql +=
    " WHERE rules.source = 'learned' AND rules.enabled = 1 AND rules.created_at = rules.updated_at";
  return [
    db
      .prepare(
        'INSERT INTO ai_examples (id, normalized_name, raw_name, amount, currency, category_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(newId('ex'), key, txn.rawName, txn.amount, txn.currency, categoryId, now),
    toStatement(db, upsert),
  ];
}
