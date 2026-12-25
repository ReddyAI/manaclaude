import {
  parseDateWithFormat,
  type Account,
  type CsvMapping,
  type CurrencyCode,
  type Id,
  type ImportCommitResult,
  type DuplicateMetadataPreview,
  type ImportDuplicateCandidate,
  type ImportMergeLine,
  type ImportPreview,
  type ImportPreviewOptions,
  type ImportPreviewRow,
  type ImportRecord,
  type ParsedAccount,
} from '@manaclaude/shared';

/**
 * The rules of the import screen, with no screen in them: what is sent for a
 * preview, which rows a save would add or leave out, what still stops a
 * save, and the totals to compare against the source. Everything here is a
 * pure function of the preview and the choices made.
 */

/** Where the rows of one account named in the file go. */
export type SourceChoice =
  /** Let the file decide: an existing account with that name or number, else a new account. */
  | { kind: 'file' }
  | { kind: 'account'; accountId: Id }
  /** Leave every row of this source out of the import. */
  | { kind: 'skip' };

/** The choices on screen. A preview is made from them; changing most of them needs a new preview. */
export interface ImportOptions {
  /** Inclusive, "YYYY-MM-DD"; '' means no limit. */
  fromDate: string;
  toDate: string;
  /** The destination of a file that does not name its account. */
  accountId: Id | null;
  /** Per account named in the file. A missing entry means { kind: 'file' }. */
  sources: Record<string, SourceChoice>;
  /** How ambiguous dates are read (Monefy, QIF); null lets the backend decide. */
  dayFirst: boolean | null;
  /** For files with no currency of their own; null lets the destination decide. */
  currency: CurrencyCode | null;
  /** CSV columns chosen by hand; null uses the saved or suggested ones. */
  mapping: CsvMapping | null;
  /** CSV: lines above the header. Only used while `mapping` is null. */
  skipRows: number | null;
}

export const EMPTY_OPTIONS: ImportOptions = {
  fromDate: '',
  toDate: '',
  accountId: null,
  sources: {},
  dayFirst: null,
  currency: null,
  mapping: null,
  skipRows: null,
};

export function isLocalDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && parseDateWithFormat(text, 'YYYY-MM-DD') !== null;
}

/** A plain sentence when the dates cannot be used; null when they are fine. */
export function dateProblem(options: Pick<ImportOptions, 'fromDate' | 'toDate'>): string | null {
  const { fromDate, toDate } = options;
  if (fromDate && !isLocalDate(fromDate)) return 'Pick the first date, or leave it empty.';
  if (toDate && !isLocalDate(toDate)) return 'Pick the last date, or leave it empty.';
  if (fromDate && toDate && fromDate > toDate) return 'The first date is after the last date.';
  return null;
}

/** What POST /v1/imports is sent for these choices. */
export function toRequest(options: ImportOptions): ImportPreviewOptions {
  const req: ImportPreviewOptions = {};
  const mappings: Record<string, Id> = {};
  for (const [name, choice] of Object.entries(options.sources))
    if (choice.kind === 'account') mappings[name] = choice.accountId;
  if (Object.keys(mappings).length > 0) req.accountMappings = mappings;
  else if (options.accountId) req.accountId = options.accountId;
  if (options.fromDate) req.fromDate = options.fromDate;
  if (options.toDate) req.toDate = options.toDate;
  if (options.currency) req.currency = options.currency;
  if (options.dayFirst !== null) req.preferDayFirst = options.dayFirst;
  if (options.mapping) {
    req.mapping = options.mapping;
    if (options.mapping.skipRows > 0) req.skipRows = options.mapping.skipRows;
  } else if (options.skipRows) req.skipRows = options.skipRows;
  return req;
}

/** Two sets of choices with the same key give the same preview. ("Leave out" needs no new preview.) */
export function requestKey(options: ImportOptions): string {
  const req = toRequest(options);
  return JSON.stringify(
    Object.keys(req)
      .sort()
      .map((k) => [k, (req as Record<string, unknown>)[k]]),
  );
}

/** Venmo: the row's name and note go on a line your bank lists already. No row is added. */
function namesBankLine(row: ImportPreviewRow): boolean {
  return row.bankLine !== undefined && row.decision === 'existing';
}

/** One account named in the file, and what the backend would do with it by itself. */
export interface SourceInfo {
  name: string;
  /** The rows that go into it. What is on another account's list is not among them. */
  rows: number;
  /** The existing account its rows resolved to (by mapping, name or number). */
  resolvedAccountId: Id | null;
  /** The account the save would make for it; null when it resolved or cannot be made. */
  create: ParsedAccount | null;
}

export function sourcesOf(preview: ImportPreview): SourceInfo[] {
  const byName = new Map<string, SourceInfo>();
  for (const row of preview.rows) {
    // Settled on another account's list, now or by an earlier import.
    if (!row.accountName || (row.matchedTransactionId && !row.accountId) || namesBankLine(row))
      continue;
    const info = byName.get(row.accountName);
    if (info) info.rows += 1;
    else
      byName.set(row.accountName, {
        name: row.accountName,
        rows: 1,
        resolvedAccountId: row.accountId,
        create: preview.accountsToCreate.find((a) => a.name === row.accountName) ?? null,
      });
  }
  return [...byName.values()];
}

/**
 * "Same purchase": the file row is not added; its notes, its category or both
 * are copied onto the saved transaction the person picked (Codex's #57).
 */
export interface MergeChoice {
  /** What the Worker said copying would do, with the token the commit sends back. */
  preview: DuplicateMetadataPreview;
  copyNotes: boolean;
  copyCategory: boolean;
}

/** The choices made while looking at one preview. */
export interface Review {
  /** Possible duplicates, by the file row's line. 'merge' has its details in `merges`. */
  decisions: Record<number, 'keep' | 'skip' | 'merge'>;
  /** The details of each 'merge' answer, by line. Tied to this preview; never carried to another. */
  merges?: Readonly<Record<number, MergeChoice>>;
  /** The lines that could not be read are knowingly left out. */
  skipErrors: boolean;
  /**
   * Rows left out one by one in the preview list, by the file's line number,
   * each with the row as it read when it was left out. They stay left out
   * through a new preview (see `carryLeftOut`) until put back or another
   * file is picked. A line that is not a row of the preview on screen (it is
   * outside the dates, say) is kept here but counts for nothing.
   */
  leftOut: Readonly<Record<number, RowMark>>;
}

/** What tells one row of a file from another. */
export type RowMark = Pick<ImportPreviewRow, 'date' | 'amount' | 'rawName' | 'accountName'>;

export function markOf(row: ImportPreviewRow): RowMark {
  return { date: row.date, amount: row.amount, rawName: row.rawName, accountName: row.accountName };
}

export const EMPTY_REVIEW: Review = { decisions: {}, skipErrors: false, leftOut: {} };

function leftOutBySource(row: ImportPreviewRow, options: ImportOptions): boolean {
  return (
    row.accountName !== null &&
    options.sources[row.accountName]?.kind === 'skip' &&
    // Its place is the bank's line, so it needs no account.
    !namesBankLine(row)
  );
}

/**
 * Monefy transfers: line -> the other side's line. The Worker saves both sides
 * and their link together, so they are left out together too.
 */
export function transferPartners(preview: ImportPreview): Map<number, number> {
  const partner = new Map<number, number>();
  for (const t of preview.monefyTransfers ?? []) {
    partner.set(t.outLine, t.inLine);
    partner.set(t.inLine, t.outLine);
  }
  return partner;
}

/** A usable "same purchase" answer for this line, or null. */
export function mergeOf(review: Review, line: number): MergeChoice | null {
  if (review.decisions[line] !== 'merge') return null;
  const m = review.merges?.[line];
  return m && (m.copyNotes || m.copyCategory) ? m : null;
}

/** The skipLines, keepLines and mergeLines of the commit request. */
export function commitLines(
  preview: ImportPreview,
  options: ImportOptions,
  review: Review,
): { skipLines: number[]; keepLines: number[]; mergeLines?: ImportMergeLine[] } {
  const skip = new Set<number>();
  for (const row of preview.rows)
    if (leftOutBySource(row, options) || review.leftOut[row.line]) skip.add(row.line);
  if (review.skipErrors) for (const e of preview.errors) skip.add(e.line);
  for (const c of preview.duplicateCandidates ?? [])
    if (review.decisions[c.line] === 'skip') skip.add(c.line);
  // One side of a Monefy transfer left out leaves out the other.
  const partner = transferPartners(preview);
  for (const line of [...skip]) {
    const other = partner.get(line);
    if (other !== undefined) skip.add(other);
  }
  const keep = new Set<number>();
  const merges: ImportMergeLine[] = [];
  for (const c of preview.duplicateCandidates ?? []) {
    if (skip.has(c.line)) continue;
    const decision = review.decisions[c.line];
    if (decision === 'keep') keep.add(c.line);
    const m = partner.has(c.line) ? null : mergeOf(review, c.line);
    if (m)
      merges.push({
        line: c.line,
        transactionId: m.preview.transactionId,
        previewToken: m.preview.previewToken,
        ...(m.copyNotes ? { copyNotes: true } : {}),
        ...(m.copyCategory ? { copyCategory: true } : {}),
      });
  }
  const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);
  // Only present when there is one, so a request without merges looks as it always did.
  return merges.length
    ? {
        skipLines: sorted(skip),
        keepLines: sorted(keep),
        mergeLines: merges.sort((a, b) => a.line - b.line),
      }
    : { skipLines: sorted(skip), keepLines: sorted(keep) };
}

/**
 * The answer to one possible duplicate. A row left out by hand counts as
 * "skip the file's row": it is the same thing said in another place.
 */
export function duplicateAnswer(
  review: Review,
  line: number,
): 'keep' | 'skip' | 'merge' | undefined {
  if (review.leftOut[line]) return 'skip';
  const d = review.decisions[line];
  // A 'merge' without its details (or with nothing to copy) is no answer yet.
  if (d === 'merge') return mergeOf(review, line) ? 'merge' : undefined;
  return d;
}

/**
 * The rows that can be ticked or unticked one by one in the preview list,
 * and where each stands: 'in' is imported, 'out' was left out by hand. Rows
 * settled somewhere else are not offered: their account is left out, they
 * have a keep-or-skip question of their own, or they are already stored.
 */
export function rowChoices(
  preview: ImportPreview,
  options: ImportOptions,
  review: Review,
): Map<number, 'in' | 'out'> {
  const candidates = new Set((preview.duplicateCandidates ?? []).map((c) => c.line));
  const choices = new Map<number, 'in' | 'out'>();
  for (const row of preview.rows) {
    if (leftOutBySource(row, options) || candidates.has(row.line)) continue;
    if (review.leftOut[row.line]) choices.set(row.line, 'out');
    else if (
      namesBankLine(row) ||
      (row.decision !== 'already_imported' && row.decision !== 'existing')
    )
      choices.set(row.line, 'in');
  }
  return choices;
}

/** Does the date order still need an explicit answer before this preview may be saved? */
export function needsDateConfirmation(preview: ImportPreview, used: ImportOptions): boolean {
  if (preview.requiresDateConfirmation) return true;
  const csv = preview.csv;
  return Boolean(csv && csv.dateFormatAmbiguous && !csv.usedSavedMapping && !used.mapping);
}

/** Money in and out for one destination and currency, straight from the file's rows. */
export interface TotalLine {
  key: string;
  label: string;
  /** The save makes this account. */
  isNew: boolean;
  currency: CurrencyCode;
  count: number;
  /** Sum of positive amounts, in minor units. */
  moneyIn: number;
  /** Sum of negative amounts as a positive number, in minor units. */
  moneyOut: number;
}

export interface ImportPlan {
  /** Rows a save would add. */
  importing: ImportPreviewRow[];
  /** Rows already stored from an earlier import of the same file rows. */
  alreadyThere: number;
  /** Rows left out by choice: a source left out, a duplicate skipped, or a row unticked in the list. */
  leftOut: number;
  /** Of those, the rows unticked in the list. */
  leftOutByHand: number;
  /** Unreadable lines knowingly left out. With `leftOut` this is what the save reports as left out. */
  unreadableLeftOut: number;
  /** Rows with no destination and none that can be made. */
  unplaced: number;
  /** Possible duplicates with no keep or skip yet. */
  undecided: ImportDuplicateCandidate[];
  /** Duplicates confirmed as the same purchase: not added, their notes or category copied. */
  merged: number;
  /** Venmo: payments whose name and note go on the bank's own line. */
  named: number;
  /** Monefy transfers a save would add, both sides each. */
  transfers: number;
  /** Unreadable lines not yet acknowledged. */
  unreadable: number;
  /** Plain sentences, each one a reason the save is not allowed yet. Empty means ready. */
  blockers: string[];
  totals: TotalLine[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Everything the screen needs to know about what a save would do right now. */
export function planImport(
  preview: ImportPreview,
  options: ImportOptions,
  used: ImportOptions,
  review: Review,
  accounts: readonly Account[],
): ImportPlan {
  const { skipLines, mergeLines } = commitLines(preview, options, review);
  const skip = new Set(skipLines);
  const mergedLines = new Set((mergeLines ?? []).map((m) => m.line));
  const creatable = new Set(preview.accountsToCreate.map((a) => a.name));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const importing: ImportPreviewRow[] = [];
  let alreadyThere = 0;
  let leftOut = 0;
  let unplaced = 0;
  let named = 0;
  for (const row of preview.rows) {
    if (skip.has(row.line)) leftOut += 1;
    else if (mergedLines.has(row.line)) continue;
    else if (namesBankLine(row)) named += 1;
    else if (row.decision === 'already_imported' || row.decision === 'existing') alreadyThere += 1;
    else if (
      row.decision === 'needs_account' &&
      !(row.accountName && creatable.has(row.accountName))
    )
      unplaced += 1;
    else importing.push(row);
  }
  const undecided = (preview.duplicateCandidates ?? []).filter(
    (c) => !skip.has(c.line) && duplicateAnswer(review, c.line) === undefined,
  );
  const importingLines = new Set(importing.map((r) => r.line));
  const transfers = (preview.monefyTransfers ?? []).filter(
    (t) => importingLines.has(t.outLine) && importingLines.has(t.inLine),
  ).length;
  const unreadable = review.skipErrors ? 0 : preview.errors.length;
  const leftOutByHand = preview.rows.filter(
    (r) => review.leftOut[r.line] && !leftOutBySource(r, options),
  ).length;

  const lines = new Map<string, TotalLine>();
  for (const row of importing) {
    const account = row.accountId ? byId.get(row.accountId) : undefined;
    const create = preview.accountsToCreate.find((a) => a.name === row.accountName);
    const currency = row.currency ?? account?.currency ?? create?.currency ?? 'USD';
    const label = account?.name ?? row.accountName ?? 'Account';
    const key = `${row.accountId ?? `new:${row.accountName ?? ''}`}|${currency}`;
    const line = lines.get(key) ?? {
      key,
      label,
      isNew: !row.accountId,
      currency,
      count: 0,
      moneyIn: 0,
      moneyOut: 0,
    };
    line.count += 1;
    if (row.amount >= 0) line.moneyIn += row.amount;
    else line.moneyOut -= row.amount;
    lines.set(key, line);
  }

  const blockers: string[] = [];
  if (requestKey(options) !== requestKey(used))
    blockers.push('You changed the choices above. Update the preview before importing.');
  if (preview.status === 'needs_mapping') blockers.push('Choose the columns first.');
  else {
    if (needsDateConfirmation(preview, used))
      blockers.push('Confirm how the dates in the file are written.');
    if (unplaced > 0)
      blockers.push(
        `${plural(unplaced, 'row has', 'rows have')} no account yet. Choose where they go.`,
      );
    if (undecided.length > 0)
      blockers.push(
        `${plural(undecided.length, 'possible duplicate needs', 'possible duplicates need')} a choice: keep or skip.`,
      );
    if (unreadable > 0)
      blockers.push(
        `${plural(unreadable, 'line', 'lines')} could not be read. Fix the file, or choose to leave ${unreadable === 1 ? 'it' : 'them'} out.`,
      );
    if (importing.length + mergedLines.size + named === 0 && blockers.length === 0)
      blockers.push('Nothing new to import.');
  }
  return {
    importing,
    alreadyThere,
    leftOut,
    leftOutByHand,
    unreadableLeftOut: review.skipErrors ? preview.errors.length : 0,
    unplaced,
    undecided,
    merged: mergedLines.size,
    named,
    transfers,
    unreadable,
    blockers,
    totals: [...lines.values()],
  };
}

const sameRow = (a: RowMark | undefined, b: RowMark | undefined) =>
  Boolean(
    a &&
    b &&
    a.date === b.date &&
    a.amount === b.amount &&
    a.rawName === b.rawName &&
    a.accountName === b.accountName,
  );

/**
 * After a new preview of the same file: keeps a keep/skip answer only when
 * the same file row is still compared against exactly the same stored
 * transactions. Anything that changed has to be looked at again.
 */
export function carryDecisions(
  before: ImportPreview | null,
  after: ImportPreview,
  decisions: Review['decisions'],
): Review['decisions'] {
  if (!before) return {};
  const kept: Review['decisions'] = {};
  for (const candidate of after.duplicateCandidates ?? []) {
    const decision = decisions[candidate.line];
    const old = (before.duplicateCandidates ?? []).find((c) => c.line === candidate.line);
    // A "same purchase" answer was checked against the old preview; ask again.
    if (!decision || decision === 'merge' || !old) continue;
    const ids = (c: ImportDuplicateCandidate) => [...c.transactionIds].sort().join('|');
    const row = (p: ImportPreview) => p.rows.find((r) => r.line === candidate.line);
    if (ids(old) === ids(candidate) && sameRow(row(before), row(after)))
      kept[candidate.line] = decision;
  }
  return kept;
}

/**
 * After a new preview of the same file: which rows left out by hand stay
 * left out. A CSV, OFX or QIF line number is the same line of the file in
 * every preview, so those rows stay out however the line is read now. A PDF
 * is read afresh each time and its rows may come back in another order, so
 * there a row stays out only if the same row is still at that number; the
 * others are put back in and reported, never left out by guesswork.
 */
export function carryLeftOut(
  after: ImportPreview,
  leftOut: Review['leftOut'],
): { leftOut: Review['leftOut']; putBack: number[] } {
  const kept: Record<number, RowMark> = {};
  const putBack: number[] = [];
  const rows = new Map(after.rows.map((r) => [r.line, r]));
  for (const [key, mark] of Object.entries(leftOut)) {
    const line = Number(key);
    const row = rows.get(line);
    if (!row || sameRow(mark, row)) kept[line] = mark;
    else if (after.format === 'pdf') putBack.push(line);
    else kept[line] = markOf(row);
  }
  return { leftOut: kept, putBack };
}

/** The counts of a saved import, read back from its record (used when the answer to the save was lost). */
export function resultFromRecord(record: ImportRecord): ImportCommitResult {
  return {
    importId: record.id,
    added: record.rowsAdded,
    matched: record.rowsMatched,
    skipped: record.rowsSkipped,
    accountsCreated: [],
    transactionIds: [],
    linked: 0,
    suggested: 0,
    warnings: record.error ? [record.error] : [],
  };
}

/** First and last transaction date among the rows; null for an empty preview. */
export function rowSpan(rows: readonly { date: string }[]): { first: string; last: string } | null {
  if (rows.length === 0) return null;
  let first = rows[0]!.date;
  let last = first;
  for (const r of rows) {
    if (r.date < first) first = r.date;
    if (r.date > last) last = r.date;
  }
  return { first, last };
}
