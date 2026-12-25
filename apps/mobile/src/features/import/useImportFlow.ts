import type { ImportCommitResult, ImportPreview, ManualAccountRequest } from '@manaclaude/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady } from '../../data/backend/config';
import { refreshDataset } from '../../data/backend/sync';
import { getFinance } from '../../data/store';
import { haptic } from '../../design/haptics';
import {
  commitImport,
  createManualAccount,
  discardImport,
  errorCode,
  errorStatus,
  getImport,
  manualAccountsSupported,
  previewDuplicateMetadata,
  previewImport,
  undoImportResult,
  type PickedFile,
} from './importApi';
import {
  carryDecisions,
  carryLeftOut,
  commitLines,
  dateProblem,
  EMPTY_OPTIONS,
  EMPTY_REVIEW,
  markOf,
  planImport,
  resultFromRecord,
  rowSpan,
  sourcesOf,
  toRequest,
  transferPartners,
  type MergeChoice,
  type ImportOptions,
  type Review,
  type TotalLine,
} from './importFlow';
import type { ManualAccountDetails } from './NewAccountForm';
import {
  clearPendingAccount,
  newCreationKey,
  readPendingAccount,
  rememberPendingAccount,
  type PendingAccount,
} from './pendingAccount';
import { clearPendingImport, readPendingImport, rememberPendingImport } from './pendingImport';
import { pickStatementFile } from './pickFile';

export type Busy = 'pick' | 'preview' | 'save' | 'check' | 'undo' | 'account' | null;

/** A save whose outcome this phone has not seen. */
export interface Unsure {
  importId: string;
  fileName: string;
  /** saving: the backend says a save is under way. unknown: the backend could not be asked. */
  state: 'saving' | 'unknown';
}

/** An account whose creation was sent without a clear answer coming back. */
export interface UnsureAccount extends PendingAccount {
  /**
   * unsure: the answer never arrived; sending the same request again is safe.
   * conflict: the Worker holds something else under this request's key, so it must not be sent again.
   */
  state: 'unsure' | 'conflict';
}

export interface Saved {
  result: ImportCommitResult;
  fileName: string;
  /** Per account and currency, for the rows that were sent. Empty when read back after an interruption. */
  totals: TotalLine[];
}

export interface FlowState {
  file: PickedFile | null;
  options: ImportOptions;
  /** The choices the preview on screen was made from. */
  used: ImportOptions;
  preview: ImportPreview | null;
  review: Review;
  busy: Busy;
  error: string | null;
  notice: string | null;
  saved: Saved | null;
  unsure: Unsure | null;
  /** How many transactions an undo removed; null until one ran. */
  undone: number | null;
  /** After an undo: copied notes and categories put back, and ones left because they changed since. */
  undoneMetadata: { restored: number; kept: number } | null;
  /** The Worker can make a bank account by hand (POST /v1/accounts/manual). */
  manualAccounts: boolean;
  pendingAccount: UnsureAccount | null;
  /** The preview was read with a column layout saved from an earlier file of the same bank. */
  savedLayout: boolean;
  /** First and last date in the whole file, known once a preview had no date limits. */
  fileSpan: { first: string; last: string } | null;
}

const START: FlowState = {
  file: null,
  options: EMPTY_OPTIONS,
  used: EMPTY_OPTIONS,
  preview: null,
  review: EMPTY_REVIEW,
  busy: null,
  error: null,
  notice: null,
  saved: null,
  unsure: null,
  undone: null,
  undoneMetadata: null,
  manualAccounts: false,
  pendingAccount: null,
  savedLayout: false,
  fileSpan: null,
};

/** What a new file or "start over" does not wipe. */
const keep = (s: FlowState) => ({
  manualAccounts: s.manualAccounts,
  pendingAccount: s.pendingAccount,
});

const CHANGED_NOTICE =
  'Your transactions changed while you were reviewing, so the preview was made again. Check it, then import.';

const HISTORY_NOTICE =
  'History sources or your saved history changed while you were reviewing, so the file was read again under the current settings. Any "keep both" answers were cleared; check the rows again, then import.';

/**
 * The import screen's state and what can be done with it: pick a file, make
 * a preview from the choices, answer the review questions, save, find out
 * what happened to an interrupted save, and undo.
 */
export function useImportFlow() {
  const [state, setState] = useState<FlowState>(START);
  const ref = useRef(state);
  const alive = useRef(true);
  const set = useCallback((patch: Partial<FlowState>) => {
    if (!alive.current) return;
    ref.current = { ...ref.current, ...patch };
    setState(ref.current);
  }, []);

  const setOptions = useCallback(
    (patch: Partial<ImportOptions>) => set({ options: { ...ref.current.options, ...patch } }),
    [set],
  );

  const setReview = useCallback(
    (patch: Partial<Review>) => set({ review: { ...ref.current.review, ...patch } }),
    [set],
  );

  const decide = useCallback(
    (lines: readonly number[], decision: 'keep' | 'skip') => {
      const decisions = { ...ref.current.review.decisions };
      const merges = { ...ref.current.review.merges };
      for (const line of lines) {
        decisions[line] = decision;
        delete merges[line];
      }
      // An answer given here replaces an earlier untick of the same row in the list.
      const leftOut = { ...ref.current.review.leftOut };
      for (const line of lines) delete leftOut[line];
      setReview({ decisions, leftOut, merges });
    },
    [setReview],
  );

  /**
   * "Same purchase as this saved transaction": asks the Worker what copying the
   * file row's notes and category would do. Nothing is changed until the save.
   * Returns a sentence when it could not be asked.
   */
  const askMerge = useCallback(
    async (line: number, transactionId: string): Promise<string | null> => {
      const preview = ref.current.preview;
      if (!preview) return null;
      try {
        const answer = await previewDuplicateMetadata(preview.importId, { line, transactionId });
        // The file was read again meanwhile: this answer is for the old preview.
        if (ref.current.preview?.importId !== preview.importId) return null;
        const choice: MergeChoice = {
          preview: answer,
          copyNotes: answer.notes.available,
          copyCategory: answer.category.available,
        };
        const leftOut = { ...ref.current.review.leftOut };
        delete leftOut[line];
        setReview({
          decisions: { ...ref.current.review.decisions, [line]: 'merge' },
          merges: { ...ref.current.review.merges, [line]: choice },
          leftOut,
        });
        return null;
      } catch (e) {
        if (isSuperseded(e)) return errorText(e);
        if (errorStatus(e) === 404)
          return 'Your backend cannot copy notes or categories from a file yet. Keep both or skip the row.';
        return errorText(e);
      }
    },
    [setReview],
  );

  /** Turns copying the notes or the category of one "same purchase" answer on or off. */
  const setMergeCopy = useCallback(
    (line: number, patch: Partial<Pick<MergeChoice, 'copyNotes' | 'copyCategory'>>) => {
      const current = ref.current.review.merges?.[line];
      if (!current) return;
      const next = { ...current, ...patch };
      next.copyNotes = next.copyNotes && current.preview.notes.available;
      next.copyCategory = next.copyCategory && current.preview.category.available;
      setReview({ merges: { ...ref.current.review.merges, [line]: next } });
    },
    [setReview],
  );

  /** Leaves one row of the file out of the import, or puts it back. */
  const leaveOut = useCallback(
    (line: number, out: boolean) => {
      const leftOut = { ...ref.current.review.leftOut };
      const preview = ref.current.preview;
      // The two sides of a Monefy transfer are saved together, so they go in and out together.
      const other = preview ? transferPartners(preview).get(line) : undefined;
      for (const l of other === undefined ? [line] : [line, other]) {
        const row = preview?.rows.find((r) => r.line === l);
        if (!out) delete leftOut[l];
        else if (row) leftOut[l] = markOf(row);
      }
      setReview({ leftOut });
    },
    [setReview],
  );

  /** Puts back every row that was left out one by one. */
  const putRowsBack = useCallback(() => setReview({ leftOut: {} }), [setReview]);

  /** Whether a file was picked. */
  const pick = useCallback(async (): Promise<boolean> => {
    set({ busy: 'pick', error: null });
    try {
      const picked = await pickStatementFile();
      if (!picked) return false;
      const old = ref.current.preview;
      if (old && !ref.current.saved) void discardImport(old.importId).catch(() => {});
      set({ ...START, ...keep(ref.current), file: picked });
      return true;
    } catch (e) {
      set({ error: errorText(e) });
      return true;
    } finally {
      set({ busy: null });
    }
  }, [set]);

  const loadPreview = useCallback(
    async (notice: string | null = null, dropDecisions = false) => {
      const { file, options, preview: old, review } = ref.current;
      if (!file) return;
      const problem = dateProblem(options);
      if (problem) {
        set({ error: problem });
        return;
      }
      set({ busy: 'preview', error: null, notice });
      try {
        let asked = options;
        let next: ImportPreview;
        try {
          next = await previewImport(file, toRequest(asked));
        } catch (e) {
          // One destination was chosen, but the file holds several accounts: read
          // it without one, so each account in it can be placed below.
          if (!asked.accountId || !/multiple accounts/i.test(errorText(e))) throw e;
          asked = { ...asked, accountId: null };
          next = await previewImport(file, toRequest(asked));
          notice = 'This file holds more than one account. Choose where each one goes.';
        }
        // A column layout saved from an earlier file of this bank carries that
        // file's count of lines above the header. This file's header was found
        // where we said it is, so read it from there: otherwise its first rows
        // would be skipped without a word. A Worker with Codex's #31 already
        // does this (its mapping.skipRows is this request's), so the second
        // preview below only happens with an older Worker.
        const ownSkip = asked.skipRows ?? 0;
        const savedLayout = next.csv?.usedSavedMapping
          ? true
          : asked.mapping !== null && ref.current.savedLayout && asked.mapping === options.mapping;
        if (next.csv?.usedSavedMapping && next.mapping && next.mapping.skipRows !== ownSkip) {
          void discardImport(next.importId).catch(() => {});
          asked = { ...asked, mapping: { ...next.mapping, skipRows: ownSkip } };
          next = await previewImport(file, toRequest(asked));
        }
        // A file that names its one account, with a destination already picked:
        // show the pick against that name (it means the same to the backend).
        const names = sourcesOf(next).map((s) => s.name);
        const picked = asked.accountId;
        if (picked && names.length > 0)
          asked = {
            ...asked,
            accountId: null,
            sources: Object.fromEntries(
              names.map((n) => [n, { kind: 'account' as const, accountId: picked }]),
            ),
          };
        if (/venmo/i.test(file.name) && next.csv)
          notice = [
            notice,
            'This looks like a Venmo statement, but your backend read it as a file from a bank. Either the backend is older than this app, or Venmo changed the file.',
          ]
            .filter(Boolean)
            .join(' ');
        // Each preview is its own import record; the one it replaces is not needed any more.
        if (old) void discardImport(old.importId).catch(() => {});
        const sameErrors =
          old !== null && JSON.stringify(old.errors) === JSON.stringify(next.errors);
        const carried = carryLeftOut(next, ref.current.review.leftOut);
        if (carried.putBack.length > 0) {
          const n = carried.putBack.length;
          notice = [
            notice,
            `${n} ${n === 1 ? 'row you left out was' : 'rows you left out were'} read differently this time, so ${n === 1 ? 'it is' : 'they are'} back in the import. Untick ${n === 1 ? 'it' : 'them'} again if ${n === 1 ? 'it' : 'they'} should stay out.`,
          ]
            .filter(Boolean)
            .join(' ');
        }
        set({
          preview: next,
          // Choices edited while the preview was loading stay as edited (and show as changed).
          options: asked === options ? ref.current.options : asked,
          used: asked,
          savedLayout,
          fileSpan:
            !next.dateRange?.from && !next.dateRange?.to
              ? rowSpan(next.rows)
              : ref.current.fileSpan,
          notice,
          review: {
            // After a history-settings change no earlier answer is carried over.
            decisions: dropDecisions ? {} : carryDecisions(old, next, review.decisions),
            skipErrors: review.skipErrors && sameErrors,
            leftOut: carried.leftOut,
            merges: {},
          },
        });
        // The review shows the stored side of each possible duplicate; load any the app does not have yet.
        const known = new Set(getFinance().transactions.map((t) => t.id));
        if (
          (next.duplicateCandidates ?? []).some((c) =>
            c.transactionIds.some((id) => !known.has(id)),
          )
        )
          void refreshDataset();
      } catch (e) {
        set({ error: errorText(e) });
      } finally {
        set({ busy: null });
      }
    },
    [set],
  );

  const finishSaved = useCallback(
    (result: ImportCommitResult, fileName: string, totals: TotalLine[]) => {
      void clearPendingImport(result.importId);
      set({ saved: { result, fileName, totals }, unsure: null, error: null, notice: null });
      haptic('confirm');
      void refreshDataset();
    },
    [set],
  );

  /** Asks the backend where an import stands and shows the answer. */
  const check = useCallback(
    async (importId: string, fileName: string, afterConflict = false) => {
      set({ busy: 'check', error: null });
      try {
        const record = await getImport(importId);
        if (record.status === 'committed') {
          finishSaved(resultFromRecord(record), record.fileName || fileName, []);
        } else if (record.status === 'committing') {
          set({ unsure: { importId, fileName, state: 'saving' } });
        } else {
          void clearPendingImport(importId);
          const here = ref.current.preview?.importId === importId;
          if (record.status === 'preview' && here && afterConflict) {
            set({ unsure: null });
            await refreshDataset();
            await loadPreview(CHANGED_NOTICE);
            return;
          }
          set({
            unsure: null,
            notice:
              record.status === 'undone'
                ? `The import of ${fileName} was saved and then undone. Nothing from it is in your accounts.`
                : here && record.status === 'preview'
                  ? 'Nothing was saved. Check the preview and press Import again.'
                  : `The import of ${fileName} stopped before anything was saved. Pick the file again to continue.`,
          });
        }
      } catch (e) {
        if (isSuperseded(e)) set({ unsure: null, error: errorText(e) });
        else set({ unsure: { importId, fileName, state: 'unknown' } });
      } finally {
        set({ busy: null });
      }
    },
    [finishSaved, loadPreview, set],
  );

  const save = useCallback(async () => {
    const { preview, options, used, review, file } = ref.current;
    if (!preview || ref.current.busy) return;
    const plan = planImport(preview, options, used, review, getFinance().accounts);
    if (plan.blockers.length > 0) return;
    const fileName = file?.name ?? preview.fileName;
    set({ busy: 'save', error: null, notice: null });
    await rememberPendingImport(preview.importId, fileName);
    try {
      const result = await commitImport(preview.importId, commitLines(preview, options, review));
      finishSaved(result, fileName, plan.totals);
    } catch (e) {
      const code = errorCode(e);
      const status = errorStatus(e);
      if (isSuperseded(e)) {
        set({ error: errorText(e) });
      } else if (code === 'history_policy_changed') {
        // The settings or saved history moved under this preview: read the same file again.
        void clearPendingImport(preview.importId);
        set({ busy: null });
        await refreshDataset();
        await loadPreview(HISTORY_NOTICE, true);
      } else if (code === 'invalid_import_merge') {
        // A "same purchase" answer no longer fits (the transaction changed or went): ask again.
        void clearPendingImport(preview.importId);
        const decisions = { ...ref.current.review.decisions };
        for (const line of Object.keys(ref.current.review.merges ?? {}))
          delete decisions[Number(line)];
        set({
          review: { ...ref.current.review, decisions, merges: {} },
          error: `${errorText(e)} The "same purchase" answers were cleared; answer those rows again.`,
        });
      } else if (code === 'import_preview_changed' || code === 'import_duplicates_require_review') {
        // Something was added to the account since the preview: look again, never save blind.
        void clearPendingImport(preview.importId);
        set({ busy: null });
        await refreshDataset();
        await loadPreview(CHANGED_NOTICE);
      } else if (status === 0 || status === 409 || status >= 500) {
        // No clear answer (connection lost, timeout, a conflict or a server error):
        // the save may have happened. Ask instead of guessing.
        set({ busy: null });
        await check(preview.importId, fileName, status === 409);
      } else {
        void clearPendingImport(preview.importId);
        set({ error: errorText(e) });
      }
    } finally {
      set({ busy: null });
    }
  }, [check, finishSaved, loadPreview, set]);

  const undo = useCallback(async () => {
    const saved = ref.current.saved;
    if (!saved) return;
    set({ busy: 'undo', error: null });
    try {
      const r = await undoImportResult(saved.result.importId);
      set({
        undone: r.removed,
        undoneMetadata:
          r.metadataRestored || r.metadataKept
            ? { restored: r.metadataRestored ?? 0, kept: r.metadataKept ?? 0 }
            : null,
      });
      await refreshDataset();
    } catch (e) {
      set({ error: errorText(e) });
    } finally {
      set({ busy: null });
    }
  }, [set]);

  const reset = useCallback(() => {
    const { preview, saved } = ref.current;
    if (preview && !saved) void discardImport(preview.importId).catch(() => {});
    set({ ...START, ...keep(ref.current) });
  }, [set]);

  /**
   * Sends one account request and deals with every answer. The request is
   * stored first and sent as it is, so that a retry after a lost answer gets
   * the same account back instead of making a second one.
   */
  const sendAccount = useCallback(
    async (pending: PendingAccount): Promise<boolean> => {
      set({ busy: 'account', error: null });
      try {
        const { account, replayed } = await createManualAccount(pending.request);
        await clearPendingAccount();
        await refreshDataset();
        const { options, preview } = ref.current;
        const named = pending.source !== null && preview !== null;
        set({
          pendingAccount: null,
          options:
            named && pending.source !== null
              ? {
                  ...options,
                  sources: {
                    ...options.sources,
                    [pending.source]: { kind: 'account', accountId: account.id },
                  },
                }
              : { ...options, accountId: account.id, currency: null },
          notice: replayed
            ? `"${account.name}" had already been made by your first try. It is selected now; no second account was made.`
            : ref.current.notice,
        });
        return true;
      } catch (e) {
        const status = errorStatus(e);
        if (isSuperseded(e)) {
          set({ error: errorText(e) });
        } else if (status === 409) {
          // The key is already tied to other details, or its account is gone.
          // Never send it again and never swap the key without the person looking first.
          set({
            pendingAccount: { ...pending, state: 'conflict' },
            error: `${errorText(e)} Check your accounts before making "${pending.request.name}" again.`,
          });
        } else if (status === 0 || status >= 500) {
          // No answer, or the Worker failed part way: it may or may not exist.
          set({ pendingAccount: { ...pending, state: 'unsure' } });
        } else {
          // Refused outright (bad details, wrong token): nothing was made.
          await clearPendingAccount();
          set({ pendingAccount: null, error: errorText(e) });
        }
        return false;
      } finally {
        set({ busy: null });
      }
    },
    [set],
  );

  /** Makes a bank account by hand and selects it. `source` is the account in the file it is for, if any. */
  const createAccount = useCallback(
    async (details: ManualAccountDetails, source: string | null = null): Promise<boolean> => {
      if (ref.current.pendingAccount || ref.current.busy) return false;
      const request: ManualAccountRequest = { idempotencyKey: newCreationKey(), ...details };
      const pending = { request, source };
      await rememberPendingAccount(pending);
      return sendAccount(pending);
    },
    [sendAccount],
  );

  /** Sends the stored request again, unchanged. */
  const retryAccount = useCallback(async () => {
    const pending = ref.current.pendingAccount;
    if (!pending || pending.state !== 'unsure' || ref.current.busy) return;
    await sendAccount({ request: pending.request, source: pending.source });
  }, [sendAccount]);

  /** The person looked and decided to drop the stored request. */
  const forgetAccount = useCallback(async () => {
    await clearPendingAccount();
    set({ pendingAccount: null, error: null });
  }, [set]);

  useEffect(() => {
    alive.current = true;
    if (isBackendReady()) {
      void manualAccountsSupported().then((manualAccounts) => set({ manualAccounts }));
      // An account whose creation was cut off last time: offer to send the same request again.
      void readPendingAccount().then((pending) => {
        if (pending && !ref.current.pendingAccount)
          set({ pendingAccount: { ...pending, state: 'unsure' } });
      });
      // A save that was cut off last time: find out what became of it.
      void readPendingImport().then((pending) => {
        if (pending && !ref.current.file) void check(pending.importId, pending.fileName);
      });
    }
    return () => {
      alive.current = false;
    };
    // Once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    state,
    setOptions,
    setReview,
    decide,
    askMerge,
    setMergeCopy,
    leaveOut,
    putRowsBack,
    pick,
    loadPreview,
    save,
    check,
    undo,
    reset,
    createAccount,
    retryAccount,
    forgetAccount,
  };
}

export type ImportFlow = ReturnType<typeof useImportFlow>;
