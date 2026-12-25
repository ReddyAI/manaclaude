import {
  daysBetween,
  type Category,
  type ImportPreviewRow,
  type Transaction,
  type UserEditableField,
} from '@manaclaude/shared';
import { z } from 'zod';
import { bulkInsertSpecs, bulkUpdateSpecs } from '../db/bulk';
import { defineTable } from '../db/table';
import { transactionsTable } from '../db/tables';
import { tokenFor } from '../history/store';
import { badRequest, conflict } from '../util/errors';
import { categoryMatcher } from './categories';
import type { SafeImportPreview } from './safety';

export const metadataTargetSchema = z
  .object({
    line: z.number().int().positive(),
    transactionId: z.string().min(1).max(200),
  })
  .strict();
export const metadataMergeSchema = metadataTargetSchema
  .extend({
    previewToken: z.string().regex(/^[a-f0-9]{64}$/),
    copyNotes: z.boolean().optional(),
    copyCategory: z.boolean().optional(),
  })
  .refine((value) => value.copyNotes || value.copyCategory, 'Choose notes or category.');
export type MetadataMergeChoice = z.infer<typeof metadataMergeSchema>;

type Metadata = Pick<
  Transaction,
  | 'notes'
  | 'categoryId'
  | 'categorySource'
  | 'aiCategoryConfidence'
  | 'userEditedFields'
  | 'updatedAt'
> & {
  /** Only where Venmo's file named the line. */
  name?: string;
};
interface MergeEntry {
  importId: string;
  line: number;
  transactionId: string;
  accountId: string;
  sourceIdentity: string;
  beforeJson: Metadata;
  afterJson: Metadata;
  undoOutcome: 'restored' | 'kept' | null;
}
const mergeTable = defineTable<MergeEntry>({
  name: 'import_metadata_merges',
  key: ['importId', 'line'],
  columns: {
    importId: 'text',
    line: 'int',
    transactionId: 'text',
    accountId: 'text',
    sourceIdentity: 'text',
    beforeJson: 'json',
    afterJson: 'json',
    undoOutcome: 'text',
  },
});

function sourceIdentity(row: ImportPreviewRow): string | null {
  if (row.externalId) return 'external:' + row.externalId;
  return row.fingerprint ? 'fingerprint:' + row.fingerprint : null;
}
const sourceKey = (accountId: string | null, identity: string | null) =>
  JSON.stringify([accountId, identity]);

/** Resolve the file identity without overwriting the kept transaction's provider or import IDs. */
export async function mergedSources(db: D1Database, rows: readonly ImportPreviewRow[]) {
  const accountIds = [...new Set(rows.flatMap((row) => (row.accountId ? [row.accountId] : [])))];
  // What a bank paid for Venmo is in the bank's account, whichever account the row is for.
  const paid = new Set(rows.flatMap((row) => (row.paidWith ? (sourceIdentity(row) ?? []) : [])));
  if (!accountIds.length && !paid.size) return new Map<string, string>();
  const matches = await db
    .prepare(
      `SELECT m.account_id, m.source_identity, m.transaction_id
    FROM import_metadata_merges m JOIN transactions t ON t.id = m.transaction_id AND t.account_id = m.account_id
    WHERE m.undo_outcome IS NULL AND (m.account_id IN (SELECT value FROM json_each(?))
      OR m.source_identity IN (SELECT value FROM json_each(?)))`,
    )
    .bind(JSON.stringify(accountIds), JSON.stringify([...paid]))
    .all<{ account_id: string; source_identity: string; transaction_id: string }>();
  return new Map(
    matches.results.map((m) => [
      sourceKey(paid.has(m.source_identity) ? null : m.account_id, m.source_identity),
      m.transaction_id,
    ]),
  );
}

export function mergedTarget(row: ImportPreviewRow, sources: ReadonlyMap<string, string>) {
  return sources.get(sourceKey(row.paidWith ? null : row.accountId, sourceIdentity(row)));
}

export function changedDuplicate() {
  return conflict(
    'The duplicate or its metadata changed. Review it again before saving.',
    'import_preview_changed',
  );
}

function invalidDuplicate(message: string) {
  return badRequest(message, 'invalid_import_merge');
}

const NOTES_MAX = 2000;

/** The file's note below your own, or your own as it is when it has that one already. */
function withNote(current: string | null, imported: string | null): string | null {
  const added = imported?.trim();
  // Compare full note paragraphs so an existing 'Tea' in 'Tea and cake' is
  // not mistaken for an exact copy of the incoming note.
  const has = ('\n\n' + (current?.trim() ?? '') + '\n\n').includes('\n\n' + added + '\n\n');
  return added && !has ? [current, added].filter(Boolean).join('\n\n') : current;
}

export async function describeMetadataMerge(
  preview: SafeImportPreview,
  row: ImportPreviewRow | undefined,
  transaction: Transaction | undefined,
  categories: readonly Category[],
  reviewedIds: readonly string[] | undefined,
) {
  if (!row || !transaction || !reviewedIds?.includes(transaction.id))
    throw invalidDuplicate('Choose a transaction listed for this file row.');
  if (preview.sourceFormat === 'monefy' && row.transferHint)
    throw invalidDuplicate('Review both sides of a Monefy transfer together.');
  if (
    !row.accountId ||
    !sourceIdentity(row) ||
    row.pending ||
    row.splits.length ||
    transaction.pending ||
    transaction.isSplitParent ||
    transaction.splitParentId
  )
    throw invalidDuplicate('Metadata can be copied between posted transactions without splits.');
  if (
    row.accountId !== transaction.accountId ||
    row.currency !== transaction.currency ||
    row.amount !== transaction.amount ||
    Math.abs(daysBetween(row.date, transaction.date)) > 3
  )
    throw changedDuplicate();

  const appended = withNote(transaction.notes, row.notes);
  const notes = {
    current: transaction.notes,
    imported: row.notes?.trim() || null,
    proposed: appended,
    available: appended !== transaction.notes && (appended?.length ?? 0) <= NOTES_MAX,
  };

  const fileLabel = row.categoryName;
  const matchedId =
    preview.sourceFormat === 'monefy'
      ? categories.find((cat) => !cat.archived && cat.name === fileLabel)?.id
      : categoryMatcher(categories)(fileLabel);
  const proposed = categories.find((cat) => cat.id === matchedId);
  const create = !proposed && !!fileLabel && preview.sourceFormat === 'monefy';
  const category = {
    currentId: transaction.categoryId,
    currentName: categories.find((cat) => cat.id === transaction.categoryId)?.name ?? null,
    fileLabel,
    proposedId: proposed?.id ?? null,
    proposedName: proposed?.name ?? (create ? fileLabel : null),
    create,
    available:
      (create ||
        (!!proposed && proposed.id !== transaction.categoryId && proposed.kind !== 'transfer')) &&
      row.kindHint !== 'transfer' &&
      transaction.kind === 'regular' &&
      !transaction.transferLinkId,
  };
  return {
    line: row.line,
    transactionId: transaction.id,
    transaction: {
      name: transaction.name,
      date: transaction.date,
      amount: transaction.amount,
      currency: transaction.currency,
    },
    notes,
    category,
    previewToken: await tokenFor([
      preview.importId,
      row.line,
      sourceIdentity(row),
      transaction,
      notes,
      category,
    ]),
  };
}

export async function planMetadataMerges(
  preview: SafeImportPreview,
  choices: readonly MetadataMergeChoice[],
  existing: readonly Transaction[],
  categories: readonly Category[],
  reviewed: ReadonlyMap<number, readonly string[]>,
  sources: ReadonlyMap<string, string>,
  skippedLines: ReadonlySet<number>,
) {
  const lines = new Set<number>();
  const targets = new Set<string>();
  const identityCounts = new Map<string, number>();
  if (!choices.length) return [];
  for (const row of preview.rows) {
    if (skippedLines.has(row.line)) continue;
    const key = sourceKey(row.accountId, sourceIdentity(row));
    identityCounts.set(key, (identityCounts.get(key) ?? 0) + 1);
  }
  const rows = new Map(preview.rows.map((row) => [row.line, row]));
  const byId = new Map(existing.map((t) => [t.id, t]));
  const plan = [];
  for (const choice of choices) {
    const row = rows.get(choice.line);
    const target = byId.get(choice.transactionId);
    if (!row || !target || row.decision !== 'new' || mergedTarget(row, sources))
      throw changedDuplicate();
    const key = sourceKey(row.accountId, sourceIdentity(row));
    if (
      lines.has(choice.line) ||
      targets.has(choice.transactionId) ||
      identityCounts.get(key) !== 1
    )
      throw invalidDuplicate('Use each file row and each saved transaction once per import.');
    lines.add(choice.line);
    targets.add(choice.transactionId);
    const offer = await describeMetadataMerge(
      preview,
      row,
      target,
      categories,
      reviewed.get(row.line),
    );
    if (offer.previewToken !== choice.previewToken) throw changedDuplicate();
    if (
      (choice.copyNotes && !offer.notes.available) ||
      (choice.copyCategory && !offer.category.available) ||
      (!choice.copyNotes && !choice.copyCategory)
    )
      throw invalidDuplicate('Choose available notes or category from the duplicate preview.');
    plan.push({ row, target, offer, choice });
  }
  return plan;
}

function transactionMetadata(t: Transaction): Metadata {
  return {
    notes: t.notes,
    categoryId: t.categoryId,
    categorySource: t.categorySource,
    aiCategoryConfidence: t.aiCategoryConfidence,
    userEditedFields: t.userEditedFields,
    updatedAt: t.updatedAt,
  };
}

export function metadataMergeSpecs(
  importId: string,
  plan: Awaited<ReturnType<typeof planMetadataMerges>>,
  now: string,
) {
  const entries = plan.map(({ row, target, choice, offer }): MergeEntry => {
    const before = transactionMetadata(target);
    const fields = new Set<UserEditableField>(before.userEditedFields);
    if (choice.copyNotes) fields.add('notes');
    if (choice.copyCategory) fields.add('categoryId');
    return {
      importId,
      line: row.line,
      accountId: target.accountId,
      transactionId: target.id,
      sourceIdentity: sourceIdentity(row)!,
      beforeJson: before,
      afterJson: {
        ...before,
        ...(choice.copyNotes ? { notes: offer.notes.proposed } : {}),
        ...(choice.copyCategory
          ? {
              categoryId: offer.category.proposedId ?? row.categoryId,
              categorySource: 'user',
              aiCategoryConfidence: null,
            }
          : {}),
        userEditedFields: [...fields],
        updatedAt: now,
      },
      undoOutcome: null,
    };
  });
  return mergeSpecs(entries);
}

/** A payment from Venmo's file and the bank's own line for it. */
export interface NamedLine {
  row: ImportPreviewRow;
  target: Transaction;
}

/** Puts who got the money, and what for, on the bank's lines. A name you typed stays. */
export function nameLinesSpecs(importId: string, named: readonly NamedLine[], now: string) {
  return mergeSpecs(
    named.map(({ row, target }): MergeEntry => {
      const before = { ...transactionMetadata(target), name: target.name };
      const fields = new Set<UserEditableField>(before.userEditedFields);
      const name = fields.has('name') ? before.name : (row.name ?? row.rawName);
      const noted = withNote(before.notes, row.notes);
      const notes = (noted?.length ?? 0) <= NOTES_MAX ? noted : before.notes;
      // Marked as yours, so the next sync doesn't bring the bank's words back.
      if (name !== before.name) fields.add('name');
      if (notes !== before.notes) fields.add('notes');
      return {
        importId,
        line: row.line,
        accountId: target.accountId,
        transactionId: target.id,
        sourceIdentity: sourceIdentity(row)!,
        beforeJson: before,
        afterJson: { ...before, name, notes, userEditedFields: [...fields], updatedAt: now },
        undoOutcome: null,
      };
    }),
  );
}

function mergeSpecs(entries: readonly MergeEntry[]) {
  return [
    ...bulkUpdateSpecs(
      transactionsTable,
      entries.map((entry) => ({
        key: { id: entry.transactionId },
        changes: entry.afterJson,
      })),
    ),
    ...bulkInsertSpecs(mergeTable, entries),
  ];
}

/** An entry that named a bank's line has the name in it. */
const NAMED = "json_type(m.after_json, '$.name') IS NOT NULL";

/**
 * Run after taking the undo in the same batch, before removing imported
 * transactions. The last one counts what went back and what stayed.
 */
export function undoMetadataStatements(db: D1Database, importId: string, now: string) {
  return [
    // A name and a note are taken off a bank's line whatever else changed on it since.
    db
      .prepare(
        `UPDATE import_metadata_merges AS m SET undo_outcome = CASE WHEN EXISTS (
      SELECT 1 FROM transactions t WHERE t.id = m.transaction_id AND t.account_id = m.account_id
        AND t.name IS json_extract(m.after_json, '$.name')
        AND t.notes IS json_extract(m.after_json, '$.notes')
    ) THEN 'restored' ELSE 'kept' END WHERE m.import_id = ? AND undo_outcome IS NULL AND ${NAMED}`,
      )
      .bind(importId),
    db
      .prepare(
        `UPDATE transactions AS t SET name = json_extract(m.before_json, '$.name'),
        notes = json_extract(m.before_json, '$.notes'),
        user_edited_fields = (SELECT json_group_array(f.value) FROM json_each(t.user_edited_fields) f
          WHERE f.value NOT IN ('name', 'notes')
            OR f.value IN (SELECT value FROM json_each(m.before_json, '$.userEditedFields'))),
        updated_at = ?
      FROM import_metadata_merges m WHERE m.import_id = ? AND m.undo_outcome = 'restored'
        AND ${NAMED} AND t.id = m.transaction_id`,
      )
      .bind(now, importId),
    db
      .prepare(
        `UPDATE import_metadata_merges AS m SET undo_outcome = CASE WHEN EXISTS (
      SELECT 1 FROM transactions t WHERE t.id = m.transaction_id AND t.account_id = m.account_id
        AND t.updated_at IS json_extract(m.after_json, '$.updatedAt')
        AND t.notes IS json_extract(m.after_json, '$.notes')
        AND t.category_id IS json_extract(m.after_json, '$.categoryId')
        AND t.category_source IS json_extract(m.after_json, '$.categorySource')
        AND t.ai_category_confidence IS json_extract(m.after_json, '$.aiCategoryConfidence')
        AND json(t.user_edited_fields) IS json(json_extract(m.after_json, '$.userEditedFields'))
    ) AND (json_extract(m.before_json, '$.categoryId') IS NULL OR EXISTS (
      SELECT 1 FROM categories WHERE id = json_extract(m.before_json, '$.categoryId')
    )) THEN 'restored' ELSE 'kept' END
      WHERE m.import_id = ? AND undo_outcome IS NULL AND NOT (${NAMED})`,
      )
      .bind(importId),
    db
      .prepare(
        `UPDATE transactions AS t SET notes = json_extract(m.before_json, '$.notes'),
        category_id = json_extract(m.before_json, '$.categoryId'),
        category_source = json_extract(m.before_json, '$.categorySource'),
        ai_category_confidence = json_extract(m.before_json, '$.aiCategoryConfidence'),
        user_edited_fields = json_extract(m.before_json, '$.userEditedFields'), updated_at = ?
      FROM import_metadata_merges m WHERE m.import_id = ? AND m.undo_outcome = 'restored'
        AND NOT (${NAMED}) AND t.id = m.transaction_id`,
      )
      .bind(now, importId),
    db
      .prepare(
        `SELECT
        count(*) FILTER (WHERE undo_outcome = 'restored') AS metadataRestored,
        count(*) FILTER (WHERE undo_outcome = 'kept') AS metadataKept
      FROM import_metadata_merges WHERE import_id = ?`,
      )
      .bind(importId),
  ];
}
