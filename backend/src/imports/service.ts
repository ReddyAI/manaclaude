import {
  applyRules,
  assignOccurrences,
  buildSplitChildren,
  csvHeaderSignature,
  detectDelimiter,
  importFingerprint,
  impliedRateOf,
  isVenmoCsv,
  parseActualCsv,
  parseCsvTable,
  parseCsvWithMapping,
  parseOfx,
  parseQif,
  parseSureNdjson,
  parseVenmoCsv,
  suggestCsvMapping,
  type Account,
  type CsvMapping,
  type Id,
  type ImportFormat,
  type ParseResult,
  type ParsedAccount,
  type ParsedAlsoRow,
  type ParsedImportRow,
  type Transaction,
  type TransferLink,
  type ImportCommitResult,
  type ImportPreview,
  type ImportPreviewRow,
  type ImportRecord,
} from '@manaclaude/shared';
import { actingAs, counted, NOT_NEW, noteSpec, noteStatement } from '../changes/record';
import type { Env } from '../env';
import { AiDisabledError, getAi, type AiDeps } from '../ai/provider';
import { bulkInsertSpecs, type StatementSpec } from '../db/bulk';
import { selectAll } from '../db/table';
import { newestPage, type PageQuery } from '../db/pages';
import {
  accountsTable,
  categoriesTable,
  categoryGroupsTable,
  rulesTable,
  tagsTable,
  transactionsTable,
  transferLinksTable,
} from '../db/tables';
import { badRequest, conflict, notFound } from '../util/errors';
import { newId, nowIso, sha256Hex } from '../util/ids';
import { NOT_A_DEBT } from '../services/accounts';
import { recordAtmWithdrawals } from '../services/cash';
import { linkFromCandidate, linkKind } from '../services/matcher';
import { runMatchers } from '../services/money-back';
import { getSettings } from '../services/settings';
import {
  getTransaction,
  makeTransaction,
  releaseTransactionReferences,
} from '../services/transactions';
import { filterMonefyRows, filterStatementRows } from '../history/imports';
import { historyGuards, historySnapshot, readPolicy, writeHistory } from '../history/store';
import {
  balanceSpecs,
  closingBalance,
  middayOf,
  takeBalance,
  undoBalanceStatements,
} from './balance';
import { commitLeaseCutoff } from './cleanup';
import { categoryMatcher, monefyCategories } from './categories';
import { readStatement } from './pdf';
import {
  changedDuplicate,
  describeMetadataMerge,
  mergedSources,
  mergedTarget,
  metadataMergeSpecs,
  nameLinesSpecs,
  planMetadataMerges,
  undoMetadataStatements,
  type MetadataMergeChoice,
  type NamedLine,
} from './metadata';
import { isMonefyCsv, isMonefySpecialCategory, parseMonefyCsv, type MonefyDetails } from './monefy';
import {
  duplicateCandidates,
  existingForRows,
  requireCurrency,
  sameImportIdentity,
  validateDateRange,
  type SafeImportPreview,
} from './safety';
import { bankLinesNow, findBankLines } from './venmo';

export interface ImportFileInput {
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
  contentType?: string;
  format?: ImportFormat;
  /** The account the file belongs to (single-account files). */
  accountId?: Id;
  /** CSV only: use this mapping (and save it for this header layout). */
  mapping?: CsvMapping;
  /** CSV only: lines of bank preamble before the header. */
  skipRows?: number;
  /** Ambiguous dates (03/04/2026) read day-first. Defaults to true for INR accounts. */
  preferDayFirst?: boolean;
  /** Inclusive transaction dates; no change to automatic bank sync schedules. */
  fromDate?: string;
  toDate?: string;
  /** Explicit destinations for names in multi-account exports. */
  accountMappings?: Record<string, Id>;
  /** Currency for formats that do not carry it, when no destination is selected. */
  currency?: string;
  /** Where the owner is ("America/Chicago"), for files whose times are in UTC. */
  timeZone?: string;
}

/** Guesses the format from the file name and the first bytes. */
export function detectFormat(fileName: string, text: string): ImportFormat {
  const name = fileName.toLowerCase();
  if (name.endsWith('.pdf') || text.startsWith('%PDF')) return 'pdf';
  if (name.endsWith('.qif') || /^!(type|account|option)/im.test(text.slice(0, 200))) return 'qif';
  if (name.endsWith('.ofx') || name.endsWith('.qfx') || /<OFX>/i.test(text.slice(0, 2000)))
    return 'ofx';
  if (name.endsWith('.ndjson') || name.endsWith('.jsonl')) return 'sure_ndjson';
  const header = (
    parseCsvTable(text.split(/\r?\n/).slice(0, 3).join('\n'), detectDelimiter(text))[0] ?? []
  ).map((h) => h.trim().toLowerCase());
  if (
    ['account', 'date', 'payee', 'category', 'amount'].every((h) => header.includes(h)) &&
    header.includes('split_amount')
  ) {
    return 'actual_csv';
  }
  return 'csv';
}

function vaultKey(importId: Id, fileName: string, now: string): string {
  const safe = fileName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120) || 'file';
  return `vault/${now.slice(0, 7)}/${importId}/${safe}`;
}

function matchAccount(
  accounts: readonly Account[],
  parsed: { name?: string | null; mask?: string | null },
): Account | null {
  if (parsed.mask) {
    const byMask = accounts.filter((a) => a.mask === parsed.mask);
    if (byMask.length === 1) return byMask[0]!;
    if (byMask.length > 1)
      throw badRequest(
        'More than one account matches the statement mask. Select a destination explicitly.',
      );
  }
  if (parsed.name) {
    const n = parsed.name.trim().toLowerCase();
    const byName = accounts.filter((a) => a.name.trim().toLowerCase() === n);
    if (byName.length === 1) return byName[0]!;
    if (byName.length > 1)
      throw badRequest(
        'More than one account matches the file name. Select a destination explicitly.',
      );
  }
  return null;
}

function importRecord(row: Record<string, unknown>): ImportRecord {
  return {
    id: String(row.id),
    format: row.format as ImportFormat,
    status: row.status as ImportRecord['status'],
    accountId: (row.account_id as string | null) ?? null,
    fileName: String(row.file_name),
    contentType: String(row.content_type),
    size: Number(row.size),
    sha256: String(row.sha256),
    r2Key: String(row.r2_key),
    rowsTotal: Number(row.rows_total),
    rowsAdded: Number(row.rows_added),
    rowsMatched: Number(row.rows_matched),
    rowsSkipped: Number(row.rows_skipped),
    error: (row.error as string | null) ?? null,
    periodStart: (row.period_start as string | null) ?? null,
    periodEnd: (row.period_end as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    committedAt: (row.committed_at as string | null) ?? null,
  };
}

async function loadRecord(
  db: D1Database,
  id: Id,
): Promise<ImportRecord & { preview: SafeImportPreview | null }> {
  const row = await db
    .prepare('SELECT * FROM imports WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row) throw notFound('Import not found.');
  return {
    ...importRecord(row),
    preview: row.preview ? (JSON.parse(String(row.preview)) as SafeImportPreview) : null,
  };
}

export async function listImports(db: D1Database, query: PageQuery = {}) {
  const { rows, nextCursor } = await newestPage(db, 'imports', query);
  return { imports: rows.map(importRecord), nextCursor };
}

export async function getImport(db: D1Database, id: Id) {
  return loadRecord(db, id);
}

export async function previewImportMetadata(
  db: D1Database,
  importId: string,
  line: number,
  transactionId: string,
) {
  const record = await loadRecord(db, importId);
  if (record.status !== 'preview' || !record.preview)
    throw conflict(
      'Open an unsaved import preview to review a duplicate.',
      'import_preview_changed',
    );
  const preview = record.preview;
  const candidate = preview.duplicateCandidates?.find((c) => c.line === line);
  if (!candidate?.transactionIds.includes(transactionId))
    throw badRequest('Choose a transaction listed for this file row.', 'invalid_import_merge');
  const row = preview.rows.find((r) => r.line === line);
  const [transaction, categories, sources] = await Promise.all([
    getTransaction(db, transactionId),
    selectAll(db, categoriesTable),
    mergedSources(db, row ? [row] : []),
  ]);
  if (!transaction || !row || mergedTarget(row, sources)) throw changedDuplicate();
  return describeMetadataMerge(preview, row, transaction, categories, candidate.transactionIds);
}

async function parseFile(
  env: Env,
  input: ImportFileInput,
  format: ImportFormat,
  text: string,
  account: Account | null,
  aiDeps: AiDeps,
  sha256: string,
): Promise<{
  pdfReading?: string | null;
  parsed: ParseResult & { monefy?: MonefyDetails; venmo?: true };
  mapping: CsvMapping | null;
  needsMapping: ImportPreview['csv'];
  period: { start: string | null; end: string | null };
  statementCheck: ImportPreview['statementCheck'];
}> {
  const currency = account?.currency ?? input.currency ?? 'USD';
  const preferDayFirst = input.preferDayFirst ?? currency === 'INR';
  const none = { start: null, end: null };
  switch (format) {
    case 'csv': {
      if (isMonefyCsv(text)) {
        if (input.mapping || input.skipRows)
          throw badRequest('Monefy columns are fixed; remove the custom CSV mapping or preamble.');
        return {
          parsed: await parseMonefyCsv(text, input.preferDayFirst),
          mapping: null,
          needsMapping: null,
          period: none,
          statementCheck: null,
        };
      }
      if (isVenmoCsv(text)) {
        if (input.mapping || input.skipRows)
          throw badRequest("Venmo's columns are fixed; remove the custom CSV mapping or preamble.");
        const { periodStart, periodEnd, check, ...parsed } = parseVenmoCsv(text, {
          timeZone: input.timeZone,
        });
        return {
          parsed: { ...parsed, venmo: true },
          mapping: null,
          needsMapping: null,
          period: { start: periodStart, end: periodEnd },
          statementCheck: check,
        };
      }
      const suggestion = suggestCsvMapping(text, { preferDayFirst, skipRows: input.skipRows ?? 0 });
      const signature = csvHeaderSignature(suggestion.headers);
      let mapping = input.mapping ?? null;
      if (!mapping) {
        const saved = await env.DB.prepare(
          'SELECT mapping FROM import_mappings WHERE signature = ?',
        )
          .bind(signature)
          .first<{ mapping: string }>();
        // Preamble length belongs to this file, not the saved header layout.
        mapping = saved
          ? { ...(JSON.parse(saved.mapping) as CsvMapping), skipRows: input.skipRows ?? 0 }
          : null;
      }
      const csvInfo = {
        headers: suggestion.headers,
        signature,
        suggestedMapping: suggestion.mapping,
        missing: suggestion.missing,
        dateFormatAmbiguous: suggestion.dateFormatAmbiguous,
        dateFormatCandidates: suggestion.dateFormatCandidates,
        usedSavedMapping: !input.mapping && mapping !== null,
      };
      if (!mapping) {
        if (suggestion.missing.length > 0) {
          return {
            parsed: {
              format,
              rows: [],
              accounts: [],
              errors: [],
              warnings: [],
              dateFormat: null,
              dateFormatAmbiguous: false,
            },
            mapping: null,
            needsMapping: csvInfo,
            period: none,
            statementCheck: null,
          };
        }
        mapping = suggestion.mapping;
      }
      const parsed = parseCsvWithMapping(text, mapping, currency);
      if (!input.mapping && !csvInfo.usedSavedMapping && suggestion.dateFormatAmbiguous) {
        parsed.warnings.push(
          `Dates could be ${suggestion.dateFormatCandidates.join(' or ')}; read as ${mapping.dateFormat}. Change it if that is wrong.`,
        );
        parsed.dateFormatAmbiguous = true;
      }
      return { parsed, mapping, needsMapping: csvInfo, period: none, statementCheck: null };
    }
    case 'qif':
      if (!account && !input.currency)
        throw badRequest('QIF does not specify currency. Select an account or provide a currency.');
      return {
        parsed: parseQif(text, { currency, preferDayFirst }),
        mapping: null,
        needsMapping: null,
        period: none,
        statementCheck: null,
      };
    case 'ofx':
      return {
        parsed: parseOfx(text),
        mapping: null,
        needsMapping: null,
        period: none,
        statementCheck: null,
      };
    case 'sure_ndjson':
      return {
        parsed: parseSureNdjson(text),
        mapping: null,
        needsMapping: null,
        period: none,
        statementCheck: null,
      };
    case 'actual_csv':
      return {
        parsed: parseActualCsv(text, { currency }),
        mapping: null,
        needsMapping: null,
        period: none,
        statementCheck: null,
      };
    case 'pdf': {
      const settings = await getSettings(env.DB);
      if (!settings.aiEnabled) throw new AiDisabledError();
      const { statement, pdfReading } = await readStatement(
        env.DB,
        sha256,
        () => getAi(env, settings, aiDeps),
        input.bytes,
        input.fileName,
        currency,
      );
      return {
        pdfReading,
        parsed: statement,
        mapping: null,
        needsMapping: null,
        period: { start: statement.periodStart, end: statement.periodEnd },
        statementCheck: statement.check,
      };
    }
  }
}

/**
 * Step 1 of every import: keep the original in the statement vault, parse it,
 * work out the account of each row and whether it is new, already imported
 * (same provider id or fingerprint) or already in the account from a sync
 * (reconciled). Nothing is written to transactions until commitImport.
 */
async function importedAccountId(format: ImportFormat, name: string, currency: string) {
  const identity = JSON.stringify([format, name.trim().toLowerCase(), currency]);
  return `acc_import_${await sha256Hex(new TextEncoder().encode(identity))}`;
}

export async function previewImport(
  env: Env,
  input: ImportFileInput,
  aiDeps: AiDeps = {},
): Promise<SafeImportPreview> {
  return previewOnce(env, input, aiDeps, true);
}

async function previewOnce(
  env: Env,
  input: ImportFileInput,
  aiDeps: AiDeps,
  retry: boolean,
): Promise<SafeImportPreview> {
  const db = env.DB;
  validateDateRange(input.fromDate, input.toDate);
  if (input.currency && !/^[A-Z]{3}$/.test(input.currency))
    throw badRequest('Currency must be a three-letter uppercase code.');
  if (input.bytes.byteLength === 0) throw badRequest('The file is empty.');
  if (input.bytes.byteLength > 20 * 1024 * 1024)
    throw badRequest('Files up to 20 MB can be imported.');
  const now = nowIso();
  const id = newId('imp');
  const sha256 = await sha256Hex(input.bytes);
  const text = new TextDecoder().decode(
    input.bytes.slice(0, input.format === 'pdf' ? 8 : undefined),
  );
  const format = input.format ?? detectFormat(input.fileName, text);
  const contentType = input.contentType || (format === 'pdf' ? 'application/pdf' : 'text/plain');
  const r2Key = vaultKey(id, input.fileName, now);
  const saveOriginal = () =>
    env.FILES.put(r2Key, input.bytes, {
      httpMetadata: { contentType },
      customMetadata: { importId: id, sha256, fileName: input.fileName.slice(0, 200) },
    });
  const removeUnlistedOriginal = async (error: unknown): Promise<never> => {
    await env.FILES.delete(r2Key);
    throw error;
  };
  const accounts = await selectAll(db, accountsTable);
  const chosen = input.accountId ? (accounts.find((a) => a.id === input.accountId) ?? null) : null;
  if (input.accountId && !chosen) throw badRequest('No such account.');
  const earlier = await db
    .prepare(
      "SELECT id, committed_at FROM imports WHERE sha256 = ? AND status = 'committed' ORDER BY committed_at LIMIT 1",
    )
    .bind(sha256)
    .first<{ id: string; committed_at: string }>();

  let parsedResult;
  try {
    parsedResult = await parseFile(
      env,
      input,
      format,
      format === 'pdf' ? '' : new TextDecoder().decode(input.bytes),
      chosen,
      aiDeps,
      sha256,
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Could not read this file.';
    await saveOriginal();
    await db
      .prepare(
        'INSERT INTO imports (id, format, status, account_id, file_name, content_type, size, sha256, r2_key, error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        id,
        format,
        'failed',
        chosen?.id ?? null,
        input.fileName,
        contentType,
        input.bytes.byteLength,
        sha256,
        r2Key,
        message,
        now,
        now,
      )
      .run()
      .catch(removeUnlistedOriginal);
    throw badRequest(
      message,
      e instanceof Error && e.name === 'AiDisabledError' ? 'ai_disabled' : 'unreadable_file',
    );
  }
  const { parsed, mapping, needsMapping, period, statementCheck } = parsedResult;
  const monefy = parsed.monefy;
  if (
    monefy?.accounts.some(
      ({ name, originalName }) =>
        name !== originalName &&
        Object.hasOwn(input.accountMappings ?? {}, originalName) &&
        !monefy.accounts.some((account) => account.name === originalName),
    )
  ) {
    throw badRequest(
      'Map each Monefy account currency separately using the account names from the preview.',
      'import_monefy_mapping_required',
    );
  }
  // Accounts an earlier import of these files made, whatever they are called now.
  const priorAccounts = new Map(
    await Promise.all(
      (
        monefy?.accounts ??
        (parsed.venmo ? parsed.accounts : []).map(({ name, currency }) => ({
          name,
          originalName: name,
          currency: currency!,
        }))
      ).map(async (source) => {
        const id = await importedAccountId(format, source.originalName, source.currency);
        return [
          source.name,
          accounts.find(
            (a) =>
              a.id === id && a.currency === source.currency && !a.connectionId && !a.externalId,
          ),
        ] as const;
      }),
    ),
  );
  const sourceNames = new Set(parsed.rows.map((r) => r.accountName));
  if (chosen && sourceNames.size > 1)
    throw badRequest(
      'This file contains multiple accounts. Map each account separately instead of selecting one destination.',
    );
  const totalParsed = parsed.rows.length;
  parsed.rows = parsed.rows.filter(
    (r) =>
      (!input.fromDate || r.date >= input.fromDate) && (!input.toDate || r.date <= input.toDate),
  );

  // Resolve the account of each row.
  const accountFor = new Map<string, Account | null>();
  const toCreate: ParsedAccount[] = [];
  const resolve = (name: string | null): Account | null => {
    if (!name) return chosen;
    if (accountFor.has(name)) return accountFor.get(name)!;
    const info = parsed.accounts.find((a) => a.name === name);
    const mappedId = Object.hasOwn(input.accountMappings ?? {}, name)
      ? input.accountMappings?.[name]
      : undefined;
    const mapped = mappedId ? accounts.find((a) => a.id === mappedId) : undefined;
    if (mappedId && !mapped) throw badRequest('An account mapping points to a missing account.');
    const found =
      chosen ??
      mapped ??
      priorAccounts.get(name) ??
      matchAccount(
        monefy
          ? accounts.filter(
              (a) =>
                !a.connectionId &&
                !a.externalId &&
                a.currency === info?.currency &&
                !a.id.startsWith('acc_import_'),
            )
          : accounts,
        {
          name,
          mask: info?.mask,
        },
      );
    accountFor.set(name, found);
    if (!found && info && !toCreate.includes(info)) toCreate.push(info);
    return found;
  };
  const rowAccounts = parsed.rows.map((r) => resolve(r.accountName));
  const occ = assignOccurrences(
    parsed.rows.map((r, i) => ({
      ...r,
      accountId: rowAccounts[i]?.id ?? `new:${r.accountName ?? ''}`,
    })),
  );
  const categoryFor = categoryMatcher(await selectAll(db, categoriesTable));

  let rows: ImportPreviewRow[] = parsed.rows.map((r, i) => {
    const account = rowAccounts[i] ?? null;
    const fingerprint = account && !r.externalId ? importFingerprint(account.id, r, occ[i]!) : null;
    const base: ImportPreviewRow = {
      ...r,
      currency:
        r.currency ??
        account?.currency ??
        parsed.accounts.find((a) => a.name === r.accountName)?.currency ??
        null,
      accountId: account?.id ?? null,
      fingerprint,
      occurrence: occ[i]!,
      categoryId: monefy ? null : categoryFor(r.categoryName),
      decision: 'new',
      matchedTransactionId: null,
    };
    if (!account) return { ...base, decision: 'needs_account' };
    requireCurrency(base, account);
    return base;
  });
  // History sources: a Monefy file leaves out rows on dates the bank owns; a
  // bank statement leaves out rows on dates Monefy owns.
  const historyState = await readPolicy(db);
  const history = monefy
    ? filterMonefyRows(rows, accounts, historyState)
    : filterStatementRows(format, rows, accounts, historyState);
  rows = history.rows;
  const monefyTransfers = [];
  if (monefy) {
    const retained = new Set(rows.map((r) => r.line));
    const unpaired = new Set<number>();
    for (const pair of monefy.transfers) {
      const out = retained.has(pair.outLine);
      const into = retained.has(pair.inLine);
      if (out && into) monefyTransfers.push(pair);
      else if (out || into) unpaired.add(out ? pair.outLine : pair.inLine);
    }
    // The other account may belong to the bank for this period. Keep the bank's
    // exclusion count and ask for review of the Monefy leg that lost its partner.
    for (const line of unpaired)
      parsed.errors.push({
        line,
        message:
          'The other side of this Monefy transfer is excluded by History sources. Review both accounts before importing it.',
      });
    rows = rows.filter((r) => !unpaired.has(r.line));
  }
  const [existing, sources] = await Promise.all([
    existingForRows(db, rows),
    mergedSources(db, rows),
  ]);
  for (const row of rows) {
    const matchedId =
      existing.find((t) => sameImportIdentity(row, t))?.id ?? mergedTarget(row, sources);
    if (matchedId) {
      row.decision = 'already_imported';
      row.matchedTransactionId = matchedId;
    }
  }
  const bankLines = await findBankLines(db, rows);
  for (const row of rows) {
    const line = bankLines.get(row.line);
    if (!line) continue;
    row.decision = 'existing';
    row.matchedTransactionId = line.id;
    row.bankLine = { accountId: line.accountId, name: line.name, date: line.date };
  }
  const candidates = duplicateCandidates(rows, existing, new Map(accounts.map((a) => [a.id, a])));

  const existingById = new Map(existing.map((transaction) => [transaction.id, transaction]));
  const rowsByLine = new Map(rows.map((row) => [row.line, row]));
  const legacyTransfers = monefyTransfers.some(({ outLine, inLine }) => {
    const out = existingById.get(rowsByLine.get(outLine)?.matchedTransactionId ?? '');
    const into = existingById.get(rowsByLine.get(inLine)?.matchedTransactionId ?? '');
    return out && into && (!out.transferLinkId || out.transferLinkId !== into.transferLinkId);
  });

  const balance =
    totalParsed === parsed.rows.length
      ? closingBalance(parsed, statementCheck, (info) => chosen ?? accountFor.get(info.name))
      : null;

  const preview: SafeImportPreview = {
    ...(monefy
      ? { sourceFormat: 'monefy' as const, monefyAccounts: monefy.accounts, monefyTransfers }
      : {}),
    ...(parsed.venmo ? { sourceFormat: 'venmo' as const } : {}),
    ...(balance ? { balance } : {}),
    requiresDateConfirmation:
      !!monefy && parsed.dateFormatAmbiguous && input.preferDayFirst === undefined,
    duplicateCandidates: candidates,
    ...(history.review ? { historyPolicy: history.review } : {}),
    dateRange: {
      from: input.fromDate ?? null,
      to: input.toDate ?? null,
      excluded: totalParsed - parsed.rows.length,
    },
    importId: id,
    format,
    status:
      needsMapping && needsMapping.missing.length > 0 && !mapping ? 'needs_mapping' : 'preview',
    fileName: input.fileName,
    accountId: chosen?.id ?? null,
    rows,
    accountsToCreate: toCreate.filter((info) =>
      rows.some((r) => r.decision === 'needs_account' && r.accountName === info.name),
    ),
    errors: parsed.errors,
    warnings: [
      ...parsed.warnings,
      ...(history.review?.excludedCount
        ? [
            monefy
              ? 'Source policy excludes rows separately from parse errors. A replacement month excludes every Monefy row for that account/month, including scattered entries. Bank coverage remains unknown.'
              : 'Source policy excludes statement rows on dates Monefy owns for a connected account, separately from parse errors, so they are not counted twice.',
          ]
        : []),
      ...(legacyTransfers
        ? [
            'Some transfer rows were saved without a matching link. Review the prior import before using those rows in reports.',
          ]
        : []),
      ...(candidates.length
        ? [
            'Possible duplicates need review before saving. Similar amounts and dates do not prove that transactions are the same.',
          ]
        : []),
      ...(earlier
        ? [
            `This exact file was imported before (${earlier.committed_at.slice(0, 10)}); matching rows will be skipped.`,
          ]
        : []),
    ],
    counts: {
      total: rows.length,
      new: rows.filter((r) => r.decision === 'new').length,
      alreadyImported: rows.filter((r) => r.decision === 'already_imported').length,
      existing: rows.filter((r) => r.decision === 'existing').length,
      needsAccount: rows.filter((r) => r.decision === 'needs_account').length,
    },
    csv: needsMapping,
    mapping,
    statementCheck,
    periodStart: period.start,
    periodEnd: period.end,
  };
  // Only keep an upload when it has a corresponding preview/failed record.
  // Rejected account/currency selections must not leave an unlisted vault file.
  await saveOriginal();
  // A concurrent upload can finish first while AI is running. Only publish
  // a preview if its reading agrees with the first retained one for this hash.
  const saved = await db
    .prepare(
      `INSERT INTO imports (id, format, status, account_id, file_name, content_type, size, sha256,
        r2_key, rows_total, preview, period_start, period_end, created_at, updated_at, preview_expires_at, pdf_reading)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+30 days'), ?
      WHERE ?2 != 'pdf' OR NOT EXISTS (SELECT 1 FROM imports WHERE sha256 = ?8 AND format = 'pdf'
        AND pdf_reading IS NOT NULL AND pdf_reading IS NOT ?17)`,
    )
    .bind(
      id,
      format,
      preview.status === 'needs_mapping' ? 'needs_mapping' : 'preview',
      chosen?.id ?? null,
      input.fileName,
      contentType,
      input.bytes.byteLength,
      sha256,
      r2Key,
      rows.length,
      JSON.stringify(preview),
      period.start,
      period.end,
      now,
      now,
      now,
      parsedResult.pdfReading ?? null,
    )
    .run()
    .catch(removeUnlistedOriginal);
  if (!saved.meta.changes) {
    await env.FILES.delete(r2Key);
    if (retry) return previewOnce(env, input, aiDeps, false);
    throw conflict(
      'The statement reading changed. Preview the file again.',
      'import_preview_changed',
    );
  }
  return preview;
}

export interface CommitOptions {
  /** Row line numbers the user unticked in the preview. */
  skipLines?: number[];
  /** Create accounts named in the file that don't exist yet (default true). */
  createAccounts?: boolean;
  /** Possible duplicates explicitly confirmed as distinct transactions. */
  keepLines?: number[];
  mergeLines?: MetadataMergeChoice[];
}

export interface ImportSaveResult extends ImportCommitResult {
  warnings: string[];
  policyExcluded?: number;
  metadataMerged?: number;
  bankLinesNamed?: number;
}

function newAccount(info: ParsedAccount, fallbackCurrency: string, now: string): Account {
  return {
    id: newId('acc'),
    name: info.name,
    institutionName: null,
    type: info.type ?? 'checking',
    subtype: null,
    currency: info.currency ?? fallbackCurrency,
    balance: info.balance ?? 0,
    balanceAsOf: info.balance !== null && info.balanceDate ? middayOf(info.balanceDate) : now,
    availableBalance: null,
    creditLimit: null,
    mask: info.mask,
    connectionId: null,
    externalId: null,
    includeInNetWorth: true,
    hidden: false,
    isDefaultCash: false,
    ...NOT_A_DEBT,
    openedOn: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Step 2: writes the rows the preview marked new. Unique indexes on
 * (account, provider id) and (account, fingerprint) make a double commit or
 * a repeat import add nothing (check 2).
 */
export async function commitImport(
  env: Env,
  importId: Id,
  options: CommitOptions = {},
  clock: () => Date = () => new Date(),
): Promise<ImportSaveResult> {
  const db = env.DB;
  const record = await loadRecord(db, importId);
  if (record.status === 'committed') throw conflict('This import was already saved.');
  if (!['preview', 'committing'].includes(record.status) || !record.preview)
    throw badRequest('This import has no preview to save.');
  const now = clock().toISOString();
  const staleBefore = commitLeaseCutoff(new Date(now));
  // Lock: only one commit of an import can run.
  const lock = await db
    .prepare(
      "UPDATE imports SET status = 'committing', updated_at = ? WHERE id = ? AND (status = 'preview' OR (status = 'committing' AND updated_at < ?))",
    )
    .bind(now, importId, staleBefore)
    .run();
  if ((lock.meta.changes ?? 0) !== 1) throw conflict('This import is already being saved.');
  const { preview } = record;
  try {
    return await actingAs(db, { who: 'import', skip: NOT_NEW }, () =>
      commitLocked(env, importId, preview, options, now),
    );
  } catch (e) {
    await db
      .prepare(
        "UPDATE imports SET status = 'preview', updated_at = ? WHERE id = ? AND status = 'committing' AND updated_at = ?",
      )
      .bind(now, importId, now)
      .run();
    throw e;
  }
}

async function commitLocked(
  env: Env,
  importId: Id,
  preview: SafeImportPreview,
  options: CommitOptions,
  now: string,
): Promise<ImportSaveResult> {
  const db = env.DB;
  const historyState = await readPolicy(db);
  const historySnapshotAtStart = await historySnapshot(db);
  if (
    (preview.sourceFormat === 'monefy' || preview.historyPolicy) &&
    (preview.historyPolicy?.version ?? 0) !== historyState.version
  )
    throw conflict(
      'The source policy changed. Preview the original file again before saving.',
      'history_policy_changed',
    );
  const skip = new Set(options.skipLines ?? []);
  const keep = new Set(options.keepLines ?? []);
  if (
    preview.sourceFormat === 'monefy' &&
    !preview.monefyAccounts &&
    preview.rows.some((row) => isMonefySpecialCategory(row.categoryName))
  ) {
    throw conflict(
      'Preview this Monefy file again to review its transfers and opening balances.',
      'import_preview_changed',
    );
  }
  for (const pair of preview.monefyTransfers ?? []) {
    if (skip.has(pair.outLine) !== skip.has(pair.inLine))
      throw badRequest(
        'Save both sides of a Monefy transfer or skip both.',
        'import_transfer_requires_pair',
      );
  }
  const mergeChoices = options.mergeLines ?? [];
  const mergeLines = new Set(mergeChoices.map((choice) => choice.line));
  if (mergeChoices.some((choice) => keep.has(choice.line) || skip.has(choice.line)))
    throw badRequest('Choose one review action per file row.', 'invalid_import_merge');
  if ([...skip].some((line) => keep.has(line)))
    throw badRequest('A row cannot be both kept and skipped.');
  if (preview.requiresDateConfirmation)
    throw badRequest(
      'Confirm Monefy date order by previewing again with preferDayFirst set to true or false.',
    );
  if (preview.errors.some((error) => !skip.has(error.line)))
    throw badRequest(
      'Some rows could not be read. Correct the file or explicitly skip those lines before saving.',
      'import_parse_errors',
    );
  if (preview.rows.length === 0 && !preview.historyPolicy?.excludedCount)
    throw badRequest('No transactions are available in the selected import period.');

  const [tags, existingAccounts, categories] = await Promise.all([
    selectAll(db, tagsTable),
    selectAll(db, accountsTable),
    selectAll(db, categoriesTable),
  ]);

  // Accounts named in the file that don't exist yet.
  const created: Account[] = [];
  if (preview.accountsToCreate.length > 0 && options.createAccounts !== false) {
    const byName = new Map<string, Account>();
    const originalLabels = new Map(
      preview.monefyAccounts?.map((source) => [source.name, source.originalName]),
    );
    for (const info of preview.accountsToCreate) {
      if (
        !preview.rows.some(
          (r) => r.decision === 'needs_account' && r.accountName === info.name && !skip.has(r.line),
        )
      )
        continue;
      // Another preview may have created the same account since this one was shown.
      const original = originalLabels.get(info.name) ?? info.name;
      const currency = info.currency ?? 'USD';
      const id = await importedAccountId(preview.format, original, currency);
      const eligible =
        preview.sourceFormat === 'monefy'
          ? existingAccounts.filter(
              (a) => !a.connectionId && !a.externalId && a.currency === currency,
            )
          : existingAccounts;
      const current =
        (preview.sourceFormat ? eligible.find((a) => a.id === id) : undefined) ??
        matchAccount(
          preview.monefyAccounts
            ? eligible.filter((a) => !a.id.startsWith('acc_import_'))
            : eligible,
          info,
        );
      if (
        !current &&
        preview.sourceFormat === 'monefy' &&
        existingAccounts.some((a) => a.id === id)
      )
        throw badRequest(
          'This Monefy account was linked or changed. Select its destination explicitly and preview again.',
          'import_account_required',
        );
      const acc = current ?? { ...newAccount(info, currency, now), id };
      if (!current && preview.sourceFormat === 'monefy') acc.includeInNetWorth = false;
      byName.set(info.name, acc);
      if (!current) created.push(acc);
    }
    for (const row of preview.rows) {
      const acc =
        row.decision === 'needs_account' && row.accountName
          ? byName.get(row.accountName)
          : undefined;
      if (!acc) continue;
      row.accountId = acc.id;
      row.decision = 'new';
    }
    const occ = assignOccurrences(
      preview.rows.map((r) => ({ ...r, accountId: r.accountId ?? '' })),
    );
    preview.rows.forEach((r, i) => {
      if (r.accountId && !r.externalId && !r.fingerprint)
        r.fingerprint = importFingerprint(r.accountId, r, occ[i]!);
    });
  }
  const tagByName = new Map(tags.map((t) => [t.name.toLowerCase(), t.id]));
  const accounts = new Map([...existingAccounts, ...created].map((a) => [a.id, a]));
  const categoryFor = categoryMatcher(categories);
  for (const row of preview.rows) {
    // What is on a bank's line is in that bank's account.
    if (skip.has(row.line) || row.matchedTransactionId) continue;
    const account = row.accountId ? accounts.get(row.accountId) : null;
    if (!account)
      throw badRequest(
        `Line ${row.line} has no destination account. Select an account and preview again.`,
        'import_account_required',
      );
    requireCurrency(row, account);
  }
  const current = [...accounts.values()];
  if (
    (preview.sourceFormat === 'monefy'
      ? filterMonefyRows(preview.rows, current, historyState).review.excludedCount
      : (filterStatementRows(preview.format, preview.rows, current, historyState).review
          ?.excludedCount ?? 0)) > 0
  )
    throw conflict(
      'Account source periods changed. Preview the original again.',
      'history_policy_changed',
    );
  const [existing, sources, bankLines] = await Promise.all([
    existingForRows(db, preview.rows),
    mergedSources(db, preview.rows),
    bankLinesNow(db, preview.rows),
  ]);
  const named: NamedLine[] = [];
  for (const row of preview.rows) {
    if (skip.has(row.line)) continue;
    const matchedId =
      existing.find((t) => sameImportIdentity(row, t))?.id ?? mergedTarget(row, sources);
    const target = row.bankLine && bankLines.get(row.matchedTransactionId!);
    if (matchedId) {
      row.decision = 'already_imported';
      row.matchedTransactionId = matchedId;
    } else if (target) {
      named.push({ row, target });
    } else if (row.decision === 'already_imported' || row.decision === 'existing') {
      throw conflict('Transactions changed since this preview. Preview the file again.');
    }
  }
  const candidates = duplicateCandidates(preview.rows, existing, accounts);
  for (const candidate of candidates) {
    if (!keep.has(candidate.line) || skip.has(candidate.line)) continue;
    const reviewed = preview.duplicateCandidates?.find((c) => c.line === candidate.line);
    if (
      !reviewed ||
      JSON.stringify([...reviewed.transactionIds].sort()) !==
        JSON.stringify([...candidate.transactionIds].sort())
    )
      throw conflict(
        'Duplicate candidates changed. Preview and review the file again.',
        'import_preview_changed',
      );
  }
  const unresolved = candidates.filter(
    (candidate) =>
      !skip.has(candidate.line) && !keep.has(candidate.line) && !mergeLines.has(candidate.line),
  );
  if (unresolved.length)
    throw badRequest(
      `Review possible duplicates on lines ${unresolved.map((c) => c.line).join(', ')}. Choose whether to keep, skip, or copy metadata from each row before saving.`,
      'import_duplicates_require_review',
    );
  const metadataPlan = await planMetadataMerges(
    preview,
    mergeChoices,
    existing,
    categories,
    new Map(
      preview.duplicateCandidates?.map((candidate) => [candidate.line, candidate.transactionIds]),
    ),
    sources,
    skip,
  );
  if (metadataPlan.length) {
    preview.mergedRows = metadataPlan.map(({ row, target, choice }) => ({
      line: row.line,
      transactionId: target.id,
      copiedNotes: !!choice.copyNotes,
      copiedCategory: !!choice.copyCategory,
    }));
    for (const { row, target } of metadataPlan) {
      row.decision = 'existing';
      row.matchedTransactionId = target.id;
    }
  }
  await takeBalance(db, preview);
  const newRows = preview.rows.filter((r) => r.decision === 'new' && !skip.has(r.line));
  const categoryRows = [
    ...newRows,
    ...metadataPlan
      .filter((p) => p.choice.copyCategory && p.offer.category.create)
      .map((p) => p.row),
  ];
  const custom =
    preview.sourceFormat === 'monefy'
      ? monefyCategories(categoryRows, categories)
      : { groups: [], categories: [] };

  // Rules run in memory before the rows are written (one query for the rules, none per row).
  const rules = await selectAll(db, rulesTable, 'enabled = 1');
  const parents: Transaction[] = [];
  /** Fees and the like: saved with their row, and not counted as rows. */
  const parts: Transaction[] = [];
  const transferTransactions = new Map<number, Transaction>();
  if (preview.sourceFormat === 'monefy') preview.reviewedBoundaryPairs = [];
  const childrenOf = new Map<Id, Transaction[]>();
  let skipped =
    preview.errors.filter((error) => skip.has(error.line)).length +
    (preview.historyPolicy?.excludedCount ?? 0);
  for (const row of preview.rows) {
    if (skip.has(row.line)) {
      skipped += 1;
      continue;
    }
    if (row.decision !== 'new') continue;
    const account = accounts.get(row.accountId!)!;
    let txn = toTransaction(row, account, importId, tagByName, now);
    if (row.splits.length >= 2) {
      const built = buildSplitChildren(
        txn,
        row.splits.map((s) => ({
          amount: s.amount,
          categoryId: categoryFor(s.categoryName),
          notes: s.memo ?? undefined,
        })),
        () => newId('txn'),
        now,
      );
      txn = built.parent;
      childrenOf.set(txn.id, built.children);
    } else if (rules.length > 0 && preview.sourceFormat !== 'monefy') {
      txn = applyRules(txn, rules).transaction;
    }
    if (preview.sourceFormat === 'monefy' && keep.has(row.line)) {
      const bankIds =
        candidates
          .find((c) => c.line === row.line)
          ?.transactionIds.filter((id) =>
            existing.some((t) => t.id === id && t.source === 'connector'),
          ) ?? [];
      if (bankIds.length)
        preview.reviewedBoundaryPairs!.push({
          monefyTransactionId: txn.id,
          bankTransactionIds: bankIds,
        });
    }
    if (row.transferHint && preview.sourceFormat === 'monefy')
      transferTransactions.set(row.line, txn);
    parents.push(txn);
    for (const part of row.also ?? [])
      parts.push(
        toTransaction(
          partRow(row, part, categoryFor(part.categoryName)),
          account,
          importId,
          tagByName,
          now,
        ),
      );
  }

  const transferLinks: TransferLink[] = [];
  const checkedRows = new Map(preview.rows.map((row) => [row.line, row]));
  for (const pair of preview.monefyTransfers ?? []) {
    if (skip.has(pair.outLine)) continue;
    const out = transferTransactions.get(pair.outLine);
    const into = transferTransactions.get(pair.inLine);
    if (!out || !into) {
      if (
        checkedRows.get(pair.outLine)?.decision === 'already_imported' &&
        checkedRows.get(pair.inLine)?.decision === 'already_imported'
      )
        continue;
      throw conflict(
        'One side of a Monefy transfer was already saved. Review the existing transactions or skip both rows.',
        'import_transfer_requires_pair',
      );
    }
    if (out.accountId === into.accountId)
      throw badRequest(
        'Map the two sides of a Monefy transfer to different accounts.',
        'import_transfer_requires_pair',
      );
    const kind = linkKind(accounts.get(out.accountId)!, accounts.get(into.accountId)!, out, into);
    const link = linkFromCandidate(
      {
        out,
        in: into,
        kind,
        score: null,
        impliedRate: impliedRateOf(out.amount, out.currency, into.amount, into.currency),
      },
      'confirmed',
      'user',
      now,
    );
    for (const side of [out, into]) {
      side.transferLinkId = link.id;
      side.kind = kind === 'atm_withdrawal' ? 'transfer' : kind;
    }
    transferLinks.push(link);
  }

  // Accounts, categories, parents, children, mapping and completion are ONE D1
  // transaction. A failure rolls back every write, so retry cannot lose splits
  // or create a second set of accounts.
  const parentIndex = Object.keys(transactionsTable.columns).indexOf('splitParentId');
  const children = bulkInsertSpecs(transactionsTable, [...childrenOf.values()].flat()).map((s) => ({
    ...s,
    sql: `${s.sql} AND json_extract(value, '$[${parentIndex}]') IN (SELECT id FROM transactions WHERE import_id = ?)`,
    params: [...s.params, importId],
  }));
  const matchedBefore =
    preview.rows.filter((r) => !skip.has(r.line) && r.decision === 'already_imported').length +
    metadataPlan.length +
    named.length;
  const countParents = `(SELECT count(*) FROM transactions WHERE import_id = ? AND split_parent_id IS NULL AND NOT (${IS_PART}))`;
  const unreviewed = newRows
    .filter((r) => !keep.has(r.line))
    .map((r) => ({
      accountId: r.accountId,
      date: r.date,
      amount: r.amount,
      currency: r.currency ?? accounts.get(r.accountId!)!.currency,
      externalId: r.externalId,
      fingerprint: r.fingerprint,
    }));
  const copiedCategories = metadataPlan.filter((p) => p.choice.copyCategory);
  const reviewedCategories = copiedCategories.flatMap(({ offer }) => {
    const c = categories.find((category) => category.id === offer.category.proposedId);
    return c ? [{ id: c.id, name: c.name, kind: c.kind }] : [];
  });
  const newCategoryNames = copiedCategories.flatMap(({ offer }) =>
    offer.category.create ? [offer.category.proposedName] : [],
  );
  // A confirmed decision depends on the records read for it. Plain imports
  // retain the narrower duplicate check in their SQL guard below.
  const protectReview =
    historyState.version > 0 ||
    keep.size > 0 ||
    metadataPlan.length > 0 ||
    named.length > 0 ||
    !!preview.monefyTransfers?.length ||
    preview.rows.some((row) => !skip.has(row.line) && mergedTarget(row, sources));
  const [historyGuard, historyRelease] = historyGuards(
    historyState.version,
    protectReview ? historySnapshotAtStart : undefined,
    { importId },
  );
  const specs: StatementSpec[] = [
    historyGuard,
    {
      // Fail the whole batch if a concurrent save/sync invalidated our review,
      // or another invocation reclaimed the lease. status is NOT NULL.
      sql: `UPDATE imports SET status = CASE WHEN status = 'committing' AND updated_at = ? AND NOT EXISTS (
        SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE id = j.value)
      ) AND NOT EXISTS (
        SELECT 1 FROM json_each(?) j JOIN transactions t
        ON t.account_id = json_extract(j.value, '$.accountId')
        AND t.currency = json_extract(j.value, '$.currency')
        AND t.amount = json_extract(j.value, '$.amount')
        AND abs(julianday(t.date) - julianday(json_extract(j.value, '$.date'))) <= 3
        WHERE t.split_parent_id IS NULL AND NOT (
          coalesce(t.source = 'import' AND t.external_id = json_extract(j.value, '$.externalId'), 0)
          OR coalesce(t.import_fingerprint = json_extract(j.value, '$.fingerprint'), 0)
          OR coalesce(t.external_id LIKE 'venmo:%'
            AND json_extract(j.value, '$.externalId') LIKE 'venmo:%', 0)
        )
      ) AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
        SELECT 1 FROM categories c WHERE c.id = json_extract(j.value, '$.id')
          AND c.name = json_extract(j.value, '$.name')
          AND c.kind = json_extract(j.value, '$.kind') AND c.archived = 0
      )) AND NOT EXISTS (
        SELECT 1 FROM categories c WHERE c.archived = 0 AND c.name IN (SELECT value FROM json_each(?))
      ) THEN status ELSE NULL END WHERE id = ?`,
      params: [
        now,
        JSON.stringify([
          ...new Set(
            newRows.map((r) => r.accountId).filter((id) => id && !created.some((a) => a.id === id)),
          ),
        ]),
        JSON.stringify(unreviewed),
        JSON.stringify(reviewedCategories),
        JSON.stringify(newCategoryNames),
        importId,
      ],
      rows: 1,
    },
    ...bulkInsertSpecs(accountsTable, created),
    ...bulkInsertSpecs(categoryGroupsTable, custom.groups),
    ...bulkInsertSpecs(categoriesTable, custom.categories),
    ...metadataMergeSpecs(importId, metadataPlan, now),
    ...nameLinesSpecs(importId, named, now),
    ...balanceSpecs(preview, now),
    ...bulkInsertSpecs(transactionsTable, [...parents, ...parts], 'ignore'),
    ...children,
    ...bulkInsertSpecs(transferLinksTable, transferLinks),
    {
      // An ignored transaction insert must roll back the whole pair, including
      // its link and any earlier inserts in the import.
      sql: `UPDATE imports SET status = CASE WHEN NOT EXISTS (
        SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
          SELECT 1 FROM transactions t WHERE t.id = j.value AND t.import_id = ?
        )
      ) THEN 'committed' ELSE NULL END, preview_expires_at = NULL, rows_added = ${countParents}, rows_matched = ? - ${countParents}, rows_skipped = ?, preview = ?, updated_at = ?, committed_at = ? WHERE id = ? AND status = 'committing'`,
      params: [
        JSON.stringify(
          transferLinks.flatMap((link) => [link.outTransactionId, link.inTransactionId]),
        ),
        importId,
        importId,
        matchedBefore + parents.length,
        importId,
        skipped,
        JSON.stringify(preview),
        now,
        now,
        importId,
      ],
      rows: 1,
    },
  ];
  if (preview.format === 'csv' && preview.mapping && preview.csv) {
    specs.push({
      sql: 'INSERT INTO import_mappings (signature, name, account_id, mapping, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (signature) DO UPDATE SET mapping = excluded.mapping, account_id = excluded.account_id, updated_at = excluded.updated_at',
      params: [
        preview.csv.signature,
        preview.fileName,
        preview.accountId,
        JSON.stringify(preview.mapping),
        now,
        now,
      ],
      rows: 1,
    });
  }
  // Leave room for reads and post-processing on Workers Free. Do not split the
  // transaction into independently committed batches to fit an oversized file.
  specs.push(
    noteSpec({
      what: 'ran',
      kind: 'run',
      item: importId,
      title: preview.fileName,
      detail: {
        counts: counted({
          accounts: created.length,
          added: parents.length + parts.length,
          copied: metadataPlan.length + named.length,
          skipped,
        }),
      },
    }),
  );
  if (specs.length + 1 > 21)
    throw badRequest(
      'This import is too large to save safely in one request. Choose a shorter date period.',
    );
  try {
    await writeHistory(db, [...specs, historyRelease]);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('NOT NULL constraint failed: imports.status')
    )
      throw conflict(
        'Transactions or import state changed while saving. Preview the file again.',
        'import_preview_changed',
      );
    throw error;
  }
  const addedTxns = await selectAll(
    db,
    transactionsTable,
    'import_id = ? AND split_parent_id IS NULL',
    [importId],
  );
  const partIds = new Set(parts.map((t) => t.id));
  const ids = addedTxns.flatMap((t) => (partIds.has(t.id) ? [] : [t.id]));
  const added = ids.length;
  const matched = matchedBefore + parents.length - added;
  let atm = 0;
  let match = { linked: 0, suggested: 0 };
  const warnings: string[] = [];
  try {
    if (preview.sourceFormat !== 'monefy' && (added || !metadataPlan.length)) {
      atm = await recordAtmWithdrawals(db, addedTxns);
      match = await runMatchers(db);
    }
  } catch {
    // The import is already durably saved. Do not report it as failed or invite
    // a retry just because optional transfer processing failed.
    const message = 'Transactions saved; automatic transfer processing needs to be retried.';
    warnings.push(message);
    await db
      .prepare('UPDATE imports SET error = ? WHERE id = ?')
      .bind(message, importId)
      .run()
      .catch(() => {
        /* A warning-write failure must not turn a saved import into a reported failure. */
      });
  }
  return {
    importId,
    ...(preview.historyPolicy ? { policyExcluded: preview.historyPolicy.excludedCount } : {}),
    ...(metadataPlan.length ? { metadataMerged: metadataPlan.length } : {}),
    ...(named.length ? { bankLinesNamed: named.length } : {}),
    added,
    matched,
    skipped,
    accountsCreated: created.map((a) => a.id),
    transactionIds: ids,
    linked: transferLinks.length + match.linked + atm,
    suggested: match.suggested,
    warnings,
  };
}

/** The ids of what was saved along with a row, as `partRow` makes them. */
const IS_PART = "coalesce(external_id, '') LIKE 'venmo:%/%'";

function partRow(row: ImportPreviewRow, part: ParsedAlsoRow, categoryId: Id | null) {
  return {
    ...row,
    amount: part.amount,
    rawName: part.rawName,
    name: part.name,
    notes: null,
    categoryId,
    kindHint: part.kindHint,
    externalId: row.externalId && `${row.externalId}/${part.part}`,
    fingerprint: null,
  };
}

function toTransaction(
  row: ImportPreviewRow,
  account: Account,
  importId: Id,
  tagByName: Map<string, Id>,
  now: string,
): Transaction {
  return makeTransaction(
    {
      accountId: account.id,
      date: row.date,
      amount: row.amount,
      currency: account.currency,
      originalAmount: row.amount,
      originalCurrency: row.currency ?? account.currency,
      rawName: row.rawName,
      name: row.name ?? row.rawName,
      notes: row.notes,
      categoryId: row.categoryId,
      categorySource: row.categoryId ? 'import' : null,
      userEditedFields:
        row.externalId?.startsWith('monefy:') && row.categoryId ? ['categoryId', 'notes'] : [],
      kind: row.kindHint ?? 'regular',
      pending: row.pending,
      tagIds: row.tags
        .map((t) => tagByName.get(t.toLowerCase()))
        .filter((t): t is Id => Boolean(t)),
      source: 'import',
      importId,
      externalId: row.externalId,
      importFingerprint: row.externalId ? null : row.fingerprint,
    },
    now,
  );
}

interface ImportUndoResult {
  removed: number;
  metadataRestored?: number;
  metadataKept?: number;
}

function undoAtmStatements(db: D1Database, importId: string, now: string) {
  return [
    // Include only still-linked, generated counterparts in this undo. An
    // independently entered or deliberately unlinked deposit belongs to the user.
    db
      .prepare(
        `UPDATE transactions AS deposit SET import_id=?1
      FROM transactions AS debit
      WHERE debit.import_id=?1 AND debit.source='import'
        AND deposit.transfer_link_id=debit.transfer_link_id
        AND deposit.external_id='atm:' || debit.id AND deposit.source='manual'
        AND deposit.import_id IS NULL AND deposit.amount=-debit.amount AND deposit.currency=debit.currency`,
      )
      .bind(importId),
    // Explicit wallet readings start a new generation. Older generated
    // deposits predate effect tracking and can only affect the original baseline.
    db
      .prepare(
        `UPDATE accounts SET balance=CASE WHEN balance-d.delta BETWEEN -9007199254740991 AND 9007199254740991
        THEN balance-d.delta ELSE NULL END, balance_as_of=?1, updated_at=?1
      FROM (SELECT t.account_id, sum(COALESCE(e.amount,t.amount)) AS delta FROM transactions t
        LEFT JOIN cash_entry_effects e ON e.transaction_id=t.id
        LEFT JOIN manual_balance_overrides b ON b.account_id=t.account_id
        WHERE t.import_id=?2 AND t.source='manual' AND t.external_id LIKE 'atm:%'
          AND COALESCE(e.generation,0)=COALESCE(b.cash_generation,0)
          AND COALESCE(b.current_balance_known,1)=1 GROUP BY t.account_id) d
      WHERE accounts.id=d.account_id AND accounts.type='cash' AND d.delta<>0`,
      )
      .bind(now, importId),
    db
      .prepare(
        'DELETE FROM cash_entry_effects WHERE transaction_id IN (SELECT id FROM transactions WHERE import_id=?)',
      )
      .bind(importId),
  ];
}

/** Undo the import and restore duplicate metadata when the kept transaction still matches the saved edit. */
export async function undoImport(db: D1Database, importId: Id): Promise<ImportUndoResult> {
  const record = await loadRecord(db, importId);
  if (record.status === 'undone') return { removed: 0 };
  if (record.status !== 'committed') throw conflict('Only a saved import can be undone.');
  // Its entries came from a file you still have: they are counted, not listed.
  return actingAs(db, { skip: ['deleted'] }, () => undoCommitted(db, importId, record));
}

async function undoCommitted(
  db: D1Database,
  importId: Id,
  record: Awaited<ReturnType<typeof loadRecord>>,
): Promise<ImportUndoResult> {
  const now = nowIso();
  const metadata =
    record.preview?.mergedRows?.length || record.preview?.rows.some((r) => r.bankLine)
      ? undoMetadataStatements(db, importId, now)
      : [];
  try {
    const res = await db.batch([
      db
        .prepare(
          `UPDATE imports SET status = CASE WHEN status = 'committed' THEN 'undone' ELSE NULL END,
        updated_at = ? WHERE id = ?`,
        )
        .bind(now, importId),
      ...metadata,
      noteStatement(db, {
        what: 'undone',
        kind: 'run',
        item: importId,
        title: record.fileName,
        detail: { counts: counted({ removed: record.rowsAdded }) },
      }),
      // A bank sync can adopt a matching CSV row. It now has an independent
      // provider identity, so keep it and its split, links and receipt intact.
      db
        .prepare("UPDATE transactions SET import_id=NULL WHERE import_id=? AND source='connector'")
        .bind(importId),
      ...undoBalanceStatements(db, record.preview, now),
      ...undoAtmStatements(db, importId, now),
      ...releaseTransactionReferences(db, 'import_id', importId, now),
      db
        .prepare(
          "DELETE FROM idempotency_keys WHERE scope='split' AND subject_id IN (SELECT id FROM transactions WHERE import_id=?)",
        )
        .bind(importId),
      db
        .prepare(
          'DELETE FROM split_locks WHERE parent_id IN (SELECT id FROM transactions WHERE import_id=?)',
        )
        .bind(importId),
      db
        .prepare(
          "UPDATE transfer_links SET status = 'rejected', updated_at = ? WHERE out_transaction_id IN (SELECT id FROM transactions WHERE import_id = ?) OR in_transaction_id IN (SELECT id FROM transactions WHERE import_id = ?)",
        )
        .bind(now, importId, importId),
      db
        .prepare(
          "UPDATE transactions SET transfer_link_id = NULL WHERE transfer_link_id IN (SELECT id FROM transfer_links WHERE status = 'rejected' AND (out_transaction_id IN (SELECT id FROM transactions WHERE import_id = ?) OR in_transaction_id IN (SELECT id FROM transactions WHERE import_id = ?)))",
        )
        .bind(importId, importId),
      // What was saved along with a row is not a statement row and does not count toward removed.
      db
        .prepare(
          `DELETE FROM transactions WHERE import_id=?
            AND ((source='manual' AND external_id LIKE 'atm:%') OR ${IS_PART})`,
        )
        .bind(importId),
      db.prepare('DELETE FROM transactions WHERE import_id = ?').bind(importId),
      // D1 meta.changes includes trigger writes. SQLite changes() counts only the
      // immediately preceding DELETE, within this same atomic batch.
      db.prepare('SELECT changes() AS removed'),
    ]);
    const removed = (res.at(-1)?.results[0] as { removed: number }).removed;
    const outcomes = metadata.length
      ? (res[metadata.length]?.results[0] as Pick<
          ImportUndoResult,
          'metadataRestored' | 'metadataKept'
        >)
      : {};
    return { removed, ...outcomes };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('NOT NULL constraint failed: imports.status') &&
      (await loadRecord(db, importId)).status === 'undone'
    )
      return { removed: 0 };
    throw error;
  }
}

export type { ParsedImportRow };
