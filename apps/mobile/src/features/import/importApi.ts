import type {
  DuplicateMetadataPreview,
  DuplicateMetadataRequest,
  ImportCommitRequest,
  ImportCommitResult,
  ImportDetail,
  ImportListResponse,
  ImportMapping,
  ImportMappingsResponse,
  ImportPreview,
  ImportPreviewOptions,
  ImportRecord,
  ImportResponse,
  ImportUndoResult,
  ManualAccountRequest,
  ManualAccountResponse,
  Page,
} from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';
import { isBackendReady } from '../../data/backend/config';
import { nextCursorOf, pagePath } from '../../data/backend/paging';
import { fileForm } from '../../data/backend/upload';

export interface PickedFile {
  uri: string;
  name: string;
  mimeType: string;
}

const TYPES: Record<string, string> = {
  csv: 'text/csv',
  ofx: 'application/x-ofx',
  qfx: 'application/x-ofx',
  qif: 'application/qif',
  pdf: 'application/pdf',
  txt: 'text/plain',
};

export function mimeFor(name: string, given?: string | null): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return TYPES[ext] ?? given ?? 'application/octet-stream';
}

/**
 * POST /v1/imports: the backend keeps the original in the statement vault and
 * returns a preview. Nothing is saved to your transactions yet. Every call
 * makes a new preview with its own id; the caller discards the one it replaces.
 */
export async function previewImport(
  file: PickedFile,
  opts: ImportPreviewOptions = {},
): Promise<ImportPreview> {
  const form = await fileForm(file.uri, file.name, file.mimeType, {
    accountId: opts.accountId,
    accountMappings:
      opts.accountMappings && Object.keys(opts.accountMappings).length > 0
        ? JSON.stringify(opts.accountMappings)
        : undefined,
    fromDate: opts.fromDate,
    toDate: opts.toDate,
    currency: opts.currency,
    preferDayFirst: opts.preferDayFirst === undefined ? undefined : String(opts.preferDayFirst),
    mapping: opts.mapping ? JSON.stringify(opts.mapping) : undefined,
    skipRows: opts.skipRows ? String(opts.skipRows) : undefined,
    // Venmo writes its times in UTC; the day is the one it was here.
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const res = await api<ImportResponse>('POST', '/v1/imports', form, { timeoutMs: 120_000 });
  return res.preview;
}

/** POST /v1/imports/:id/commit: saves the rows, leaving out `skipLines` and keeping `keepLines` as separate transactions. */
export function commitImport(
  importId: string,
  lines: Pick<ImportCommitRequest, 'skipLines' | 'keepLines' | 'mergeLines'> = {},
): Promise<ImportCommitResult> {
  const body: ImportCommitRequest = { createAccounts: true };
  if (lines.skipLines?.length) body.skipLines = lines.skipLines;
  if (lines.keepLines?.length) body.keepLines = lines.keepLines;
  if (lines.mergeLines?.length) body.mergeLines = lines.mergeLines;
  return api<ImportCommitResult>('POST', `/v1/imports/${importId}/commit`, body, {
    timeoutMs: 120_000,
  });
}

/**
 * POST /v1/imports/:id/duplicate-metadata/preview: what "same purchase, copy
 * from the file" would do to one saved transaction. Nothing is changed.
 */
export function previewDuplicateMetadata(
  importId: string,
  body: DuplicateMetadataRequest,
): Promise<DuplicateMetadataPreview> {
  return api<DuplicateMetadataPreview>(
    'POST',
    `/v1/imports/${importId}/duplicate-metadata/preview`,
    body,
  );
}

export function discardImport(importId: string): Promise<unknown> {
  return api('POST', `/v1/imports/${importId}/discard`, {});
}

/** GET /v1/imports/:id: where an import stands (preview, committing, committed, undone...). */
export function getImport(importId: string): Promise<ImportDetail> {
  return api<ImportDetail>('GET', `/v1/imports/${importId}`);
}

/** GET /v1/imports: the newest import records (the first page). */
export async function listImports(): Promise<ImportRecord[]> {
  return (await listImportsPage()).items;
}

/** GET /v1/imports with paging (Codex's #73): 200 a page, `cursor` for the next. */
export async function listImportsPage(cursor?: string | null): Promise<Page<ImportRecord>> {
  const r = await api<ImportListResponse>('GET', pagePath('/v1/imports', cursor));
  return { items: r.imports, nextCursor: nextCursorOf(r) };
}

/** GET /v1/import-mappings: the saved CSV layouts, most recently used first. */
export async function listImportMappings(): Promise<ImportMapping[]> {
  return (await api<ImportMappingsResponse>('GET', '/v1/import-mappings')).mappings;
}

/** DELETE /v1/imports/:id/transactions: removes what a saved import added. The file stays in the vault. */
export async function undoImport(importId: string): Promise<number> {
  return (await undoImportResult(importId)).removed;
}

/** The same undo, with what happened to copied notes and categories. */
export function undoImportResult(importId: string): Promise<ImportUndoResult> {
  return api<ImportUndoResult>('DELETE', `/v1/imports/${importId}/transactions`);
}

/** The backend's error code ("import_preview_changed", "conflict"...), or '' for anything else. */
export function errorCode(e: unknown): string {
  return e instanceof BackendError ? e.code : '';
}

export function errorStatus(e: unknown): number {
  return e instanceof BackendError ? e.status : -1;
}

// -- manual accounts ---------------------------------------------------------------------
// POST /v1/accounts/manual (shared ManualAccountRequest).

/**
 * Can "New account" be offered? Every Worker built from main since November
 * 2026 has POST /v1/accounts/manual, so the answer is yes whenever a backend
 * is set up. The app used to ask the Worker first with an empty body, which
 * always showed up as a failed request.
 */
export async function manualAccountsSupported(): Promise<boolean> {
  return isBackendReady();
}

/**
 * Makes the account, or returns the one an earlier send of the same request
 * made (`replayed: true`). Always send a request again unchanged, with its
 * original key: that is what makes a retry safe.
 */
export function createManualAccount(request: ManualAccountRequest): Promise<ManualAccountResponse> {
  return api<ManualAccountResponse>('POST', '/v1/accounts/manual', request);
}

/** DELETE /v1/import-mappings/:signature: `{ deleted }`, false when it was gone already. */
export async function deleteImportMapping(signature: string): Promise<boolean> {
  return (
    await api<{ deleted: boolean }>(
      'DELETE',
      `/v1/import-mappings/${encodeURIComponent(signature)}`,
    )
  ).deleted;
}
