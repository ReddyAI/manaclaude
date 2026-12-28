/**
 * Request and response types for the Worker API (/v1). The app imports these
 * so both sides agree. Every amount is integer minor units plus a currency.
 * Every request needs `Authorization: Bearer <APP_API_TOKEN>`, or with two-step
 * sign-in the device's own token (./two-step).
 */
import type {
  AiChoice,
  AiProvider,
  Settings,
  MoneyPolicies,
  ThinkingLevel,
} from '../model/settings';
import type {
  ColorSlot,
  CurrencyCode,
  DecimalString,
  Id,
  IsoDateTime,
  LocalDate,
  MinorUnits,
} from '../model/common';
import type { FinanceDataset } from '../model/dataset';
import type { FxRate } from '../model/fx';
import type { Receipt } from '../model/receipt';
import type { Recap } from '../model/recap';
import type { ChargeMatch, RecurringItem } from '../model/recurring';
import type { Alike, BillFields } from '../planning/bills';
import type { Rule } from '../model/rule';
import type {
  SplitLineInput,
  Transaction,
  TransactionKind,
  TransferLink,
} from '../model/transaction';
import type { Account } from '../model/account';
import type { TransactionFilter } from '../model/view';
import type { InvestmentActivityType } from '../model/investment';
import type { Goal } from '../model/budget';
import type { Category, CategoryGroup, CategoryIcon, CategoryKind, Tag } from '../model/category';
import type { CsvMapping } from '../import/csv';
import type { StatementCheck } from '../import/statement';
import type {
  DateFormat,
  ImportFormat,
  ParseIssue,
  ParsedAccount,
  ParsedImportRow,
} from '../import/types';

/** Error body for every non-2xx response. */
export interface ApiErrorBody {
  error: string;
  message: string;
}

/** GET /v1/dataset */
export type DatasetResponse = FinanceDataset;

/** GET /v1/transactions?from&to&accountId&categoryId&q&limit&offset */
export interface TransactionListResponse {
  transactions: Transaction[];
}

/** PATCH /v1/transactions/:id. Each field sent is marked as edited by the user. */
export interface TransactionPatchRequest {
  name?: string;
  date?: LocalDate;
  amount?: MinorUnits;
  categoryId?: Id | null;
  merchantId?: Id | null;
  kind?: TransactionKind;
  notes?: string | null;
  tagIds?: Id[];
  excluded?: boolean;
  reviewed?: boolean;
}

/** PATCH /v1/transactions/:id, POST /v1/transactions/:id/review and /category */
export interface TransactionResponse {
  transaction: Transaction;
}

/** POST /v1/transactions/:id/review */
export interface ReviewRequest {
  reviewed: boolean;
}

/** POST /v1/transactions/:id/split */
export interface SplitRequestBody {
  lines: SplitLineInput[];
  /** Same key on a retry or double tap returns the first result. */
  idempotencyKey: string;
}

/** POST /v1/transactions/:id/split and DELETE (undo) */
export interface SplitResponse {
  parent: Transaction;
  children: Transaction[];
  replayed: boolean;
}

/** POST /v1/transactions/:id/link */
export interface LinkRequest {
  otherTransactionId: Id;
}

export interface LinkResponse {
  link: TransferLink;
}

/** GET /v1/transfer-links?status=suggested */
export interface LinkListResponse {
  links: TransferLink[];
}

/** POST /v1/cash: fast cash entry. Negative amount = spending. */
export interface CashRequest {
  amount: MinorUnits;
  currency: CurrencyCode;
  categoryId?: Id | null;
  name?: string;
  date?: LocalDate;
  notes?: string | null;
  accountId?: Id;
  /**
   * Optional retry key: 1 to 200 ASCII letters, digits, underscores or
   * hyphens, made once per action and sent again only with the same body.
   */
  idempotencyKey?: string;
}

export interface CashResponse {
  transaction: Transaction;
  /** Only with a key: true when this answers an earlier send of the same entry. */
  replayed?: boolean;
}

/** POST /v1/accounts/cash */
export interface CreateCashAccountRequest {
  name: string;
  currency: CurrencyCode;
  balance?: MinorUnits;
  isDefault?: boolean;
  /**
   * Optional retry key: 1 to 200 ASCII letters, digits, underscores or
   * hyphens, made once per action and sent again only with the same body.
   */
  idempotencyKey?: string;
}

export interface AccountResponse {
  account: Account;
  /** Only on POST /v1/accounts/cash with a key: true when this answers an earlier send. */
  replayed?: boolean;
}

/** POST /v1/categories */
export type CreateCategoryRequest = Omit<Category, 'id' | 'order' | 'archived'> & {
  order?: number;
};

/** GET /v1/categories: every category, archived ones included, by `order`. */
export interface CategoriesResponse {
  categories: Category[];
}

/** POST /v1/categories (201) and PATCH /v1/categories/:id */
export interface CategoryResponse {
  category: Category;
}

/**
 * PATCH /v1/categories/:id. Only these keys are accepted; any other key is
 * refused. Codex's #74 added icon, color, groupId and kind: the kind must
 * match the group's, and only an unused category can change kind.
 */
export interface CategoryPatchRequest {
  name?: string;
  archived?: boolean;
  excludeFromBudget?: boolean;
  order?: number;
  icon?: CategoryIcon;
  color?: ColorSlot;
  groupId?: Id;
  kind?: CategoryKind;
}

/** DELETE /v1/categories/:id: only a category nothing uses. */
export interface CategoryDeleteResponse {
  deleted: true;
}

/** GET /v1/category-groups (Codex's #74) */
export interface CategoryGroupsResponse {
  groups: CategoryGroup[];
}

/** POST /v1/category-groups (201) and PATCH /v1/category-groups/:id */
export interface CategoryGroupResponse {
  group: CategoryGroup;
}

/** POST /v1/category-groups. Group names are distinct within a kind. */
export interface CategoryGroupCreateRequest {
  name: string;
  kind: CategoryKind;
  order?: number;
}

/** PATCH /v1/category-groups/:id. DELETE takes only an empty group. */
export interface CategoryGroupPatchRequest {
  name?: string;
  order?: number;
}

/**
 * POST /v1/category-groups/reorder (every group) or
 * /v1/category-groups/:id/reorder (every category of the group, archived
 * ones included): 1 to 2000 distinct ids in the new order. 409 means the
 * list changed: load it again.
 */
export interface ReorderRequest {
  ids: Id[];
}

export interface ReorderResponse {
  ids: Id[];
}

/** POST /v1/rules, PUT /v1/rules/:id */
export type RuleInput = Omit<Rule, 'id' | 'createdAt' | 'updatedAt' | 'source'>;

export interface RuleResponse {
  rule: Rule;
  /** Transactions changed when the rule was applied to existing rows. */
  applied: number;
}

/**
 * POST /v1/rules (or PUT /v1/rules/:id) after a preview: the same rule with
 * the preview's token. 409 `rule_preview_changed` when the draft, the rules
 * or the history changed since; preview again. `?apply=false` saves the rule
 * for future transactions only.
 */
export type RuleSaveRequest = RuleInput & { previewToken?: string };

/** One transaction a rule preview would change: only the changed fields. */
export interface RulePreviewSample {
  transactionId: Id;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  /** True when this draft makes the change, false when other rules do. */
  changedByRule: boolean;
}

/** POST /v1/rules/preview or /v1/rules/:id/preview, with the full rule. Writes nothing. */
export interface RulePreviewResponse {
  previewToken: string;
  /** Transactions that would change under all enabled rules. */
  changed: number;
  /** Of those, the ones where this draft makes a change. */
  changedByRule: number;
  /** Up to ten, this draft's own first. */
  samples: RulePreviewSample[];
}

/** GET /v1/rules, by priority. */
export interface RulesResponse {
  rules: Rule[];
}

/** POST /v1/rules/run: every enabled rule applied to every stored transaction. */
export interface RuleRunResponse {
  /** Transactions changed. */
  changed: number;
}

// ---------------------------------------------------------------------------
// Imports and the statement vault
// ---------------------------------------------------------------------------

export type ImportStatus =
  'needs_mapping' | 'preview' | 'committing' | 'committed' | 'discarded' | 'failed' | 'undone';

/**
 * - new: will be added on confirm
 * - already_imported: same provider id or fingerprint is already stored
 * - existing: reconciled with a synced or hand-entered transaction (same amount, date within 3 days)
 * - needs_account: the file names an account that doesn't exist yet
 */
export type ImportRowDecision = 'new' | 'already_imported' | 'existing' | 'needs_account';

export interface ImportPreviewRow extends ParsedImportRow {
  accountId: Id | null;
  fingerprint: string | null;
  occurrence: number;
  categoryId: Id | null;
  decision: ImportRowDecision;
  matchedTransactionId: Id | null;
  /**
   * Venmo: your bank lists this payment already ("VENMO PAYMENT 1029384").
   * Saving puts the person and the note on that line and adds no row.
   */
  bankLine?: { accountId: Id; name: string; date: LocalDate };
}

/** The closing balance of a statement, for an account you keep by hand. */
export interface ImportBalance {
  accountId: Id;
  amount: MinorUnits;
  currency: CurrencyCode;
  date: LocalDate;
}

/**
 * A row the file wants to add that looks like a transaction already in the
 * same account (same currency and signed amount, dates within three days).
 * It is only a candidate: the app shows both sides and the user chooses to
 * keep the file's row as a separate transaction or to skip it.
 */
export interface ImportDuplicateCandidate {
  /** The preview row's `line`. */
  line: number;
  /** Stored transactions it resembles. */
  transactionIds: Id[];
}

/** The inclusive dates a preview was limited to, and how many readable rows fell outside them. */
export interface ImportDateRange {
  from: LocalDate | null;
  to: LocalDate | null;
  excluded: number;
}

/**
 * Extra multipart fields of POST /v1/imports, all optional text fields.
 * `accountMappings` is sent as JSON text, `preferDayFirst` as "true" or "false".
 */
export interface ImportPreviewOptions {
  /** One destination for a file that holds a single account. */
  accountId?: Id;
  /** Source account label in the file -> existing account id, for files with several accounts. */
  accountMappings?: Record<string, Id>;
  /** Inclusive bounds on transaction dates. Neither means all rows. */
  fromDate?: LocalDate;
  toDate?: LocalDate;
  /** Three-letter code for formats that carry no currency, when no destination is selected. */
  currency?: CurrencyCode;
  /** How to read ambiguous dates such as 03/04/2026. */
  preferDayFirst?: boolean;
  /** CSV: use these columns. */
  mapping?: CsvMapping;
  /** CSV: lines of bank preamble before the header. */
  skipRows?: number;
  /** Where you are ("America/Chicago"), for files whose times are in UTC (Venmo). */
  timeZone?: string;
}

export interface CsvPreviewInfo {
  headers: string[];
  /** Saved mappings are stored under this key. */
  signature: string;
  suggestedMapping: CsvMapping;
  missing: ('date' | 'amount' | 'description')[];
  dateFormatAmbiguous: boolean;
  dateFormatCandidates: DateFormat[];
  usedSavedMapping: boolean;
}

/**
 * POST /v1/imports (multipart: file, accountId?, format?, mapping? JSON,
 * skipRows?, preferDayFirst?, commit?) returns this. Nothing is saved until
 * POST /v1/imports/:id/commit, unless commit=true was sent (not allowed for PDF).
 */
export interface ImportPreview {
  importId: Id;
  format: ImportFormat;
  status: 'needs_mapping' | 'preview';
  fileName: string;
  accountId: Id | null;
  rows: ImportPreviewRow[];
  accountsToCreate: ParsedAccount[];
  errors: ParseIssue[];
  warnings: string[];
  counts: {
    total: number;
    new: number;
    alreadyImported: number;
    existing: number;
    needsAccount: number;
  };
  csv: CsvPreviewInfo | null;
  mapping: CsvMapping | null;
  /** PDF statements: opening + rows = closing? */
  statementCheck: StatementCheck | null;
  periodStart: LocalDate | null;
  periodEnd: LocalDate | null;
  /** Set when the reader for that app's own files recognised this one. */
  sourceFormat?: 'monefy' | 'venmo';
  /** What saving makes the balance of an account kept by hand; absent when it stays as it is. */
  balance?: ImportBalance;
  /** Rows that need an explicit keep or skip before saving. They stay `decision: 'new'`. */
  duplicateCandidates?: ImportDuplicateCandidate[];
  dateRange?: ImportDateRange;
  /** The date order must be confirmed with a new preview (preferDayFirst) before saving. */
  requiresDateConfirmation?: boolean;
  /** Monefy only, once a history policy is active: rows the source policy leaves out. */
  historyPolicy?: ImportHistoryPolicyInfo;
  /** Committed explicit keep decisions on boundary pairs; not a writable request field. */
  reviewedBoundaryPairs?: { monefyTransactionId: Id; bankTransactionIds: Id[] }[];
  /**
   * Monefy (Codex's #58): each account in the file. A label used in more than
   * one currency gets one entry per currency, named like "Wallet (USD)"; that
   * `name` is the rows' accountName and the key of `accountMappings`.
   */
  monefyAccounts?: ImportMonefyAccount[];
  /** Monefy: rows the file marks as the two sides of one transfer. Saved and linked together. */
  monefyTransfers?: ImportMonefyTransfer[];
  /** GET /v1/imports/:id only: duplicates whose notes or category were copied (Codex's #57). */
  mergedRows?: ImportMergedRow[];
}

export interface ImportMonefyAccount {
  name: string;
  originalName: string;
  currency: CurrencyCode;
}

export interface ImportMonefyTransfer {
  outLine: number;
  inLine: number;
}

export interface ImportMergedRow {
  line: number;
  transactionId: Id;
  copiedNotes: boolean;
  copiedCategory: boolean;
}

/**
 * POST /v1/imports/:id/duplicate-metadata/preview with `{ line, transactionId }`:
 * what copying a duplicate file row's notes and category onto the saved
 * transaction would do. Nothing changes until the commit carries it in `mergeLines`.
 */
export interface DuplicateMetadataRequest {
  line: number;
  transactionId: Id;
}
export interface DuplicateMetadataPreview {
  line: number;
  transactionId: Id;
  previewToken: string;
  transaction: { name: string; date: LocalDate; amount: MinorUnits; currency: CurrencyCode };
  notes: {
    current: string | null;
    imported: string | null;
    proposed: string | null;
    available: boolean;
  };
  category: {
    currentId: Id | null;
    currentName: string | null;
    fileLabel: string | null;
    proposedId: Id | null;
    proposedName: string | null;
    /** The Worker makes the named Monefy category on confirmation. */
    create: boolean;
    available: boolean;
  };
}

/** One confirmed "same purchase, copy from the file" in the commit. */
export interface ImportMergeLine {
  line: number;
  transactionId: Id;
  previewToken: string;
  copyNotes?: boolean;
  copyCategory?: boolean;
}

/** POST /v1/imports/:id/commit */
export interface ImportCommitRequest {
  /** Lines left out: unticked rows, skipped duplicates, and unreadable lines the user acknowledged. */
  skipLines?: number[];
  /** Possible duplicates the user confirmed as separate transactions. A line cannot be in both lists. */
  keepLines?: number[];
  /** Duplicates confirmed as the same purchase, copying the file's notes or category (Codex's #57). */
  mergeLines?: ImportMergeLine[];
  createAccounts?: boolean;
}

export interface ImportCommitResult {
  importId: Id;
  added: number;
  matched: number;
  skipped: number;
  accountsCreated: Id[];
  transactionIds: Id[];
  linked: number;
  suggested: number;
  /** The rows were saved, but something after the save needs attention (for example transfer matching). */
  warnings?: string[];
  /** Monefy: rows the history policy left out (also counted in `skipped`). */
  policyExcluded?: number;
  /** Lines in `mergeLines` whose notes or category were copied (also counted in `matched`). */
  metadataMerged?: number;
  /** Venmo: payments put on the bank's own line (also counted in `matched`). */
  bankLinesNamed?: number;
}

/**
 * Error codes of the import routes (the `error` field of the JSON error body).
 * `import_preview_changed` comes with HTTP 409; the others with 400.
 */
export type ImportErrorCode =
  | 'import_parse_errors'
  | 'import_account_required'
  | 'import_duplicates_require_review'
  | 'import_currency_mismatch'
  | 'import_preview_changed'
  | 'invalid_import_merge'
  | 'import_transfer_requires_pair'
  | 'import_monefy_mapping_required';

/** POST /v1/imports with commit=true */
export interface ImportResponse {
  preview: ImportPreview;
  result: ImportCommitResult | null;
}

/** One stored file in the statement vault (GET /v1/vault). Download: GET /v1/vault/:id/file. */
export interface ImportRecord {
  id: Id;
  format: ImportFormat;
  status: ImportStatus;
  accountId: Id | null;
  fileName: string;
  contentType: string;
  size: number;
  sha256: string;
  r2Key: string;
  rowsTotal: number;
  rowsAdded: number;
  rowsMatched: number;
  rowsSkipped: number;
  error: string | null;
  periodStart: LocalDate | null;
  periodEnd: LocalDate | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  committedAt: IsoDateTime | null;
}

/**
 * GET /v1/vault?cursor&limit. Codex's #73: `nextCursor` is set when there is
 * an older page; pass it back as `cursor`. limit 1 to 200 (default 200).
 * 400 `invalid_cursor` or `invalid_limit`.
 */
export interface VaultListResponse {
  files: ImportRecord[];
  nextCursor?: string | null;
}

/** GET /v1/imports?cursor&limit: import records, newest first, 200 a page at most. */
export interface ImportListResponse {
  imports: ImportRecord[];
  nextCursor?: string | null;
}

/** One page of a list the Worker pages with `nextCursor` (Codex's #73). */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** GET /v1/imports/:id: the record with its stored preview. */
export interface ImportDetail extends ImportRecord {
  preview: ImportPreview | null;
}

/** DELETE /v1/imports/:id/transactions (undo): how many transactions were removed. */
export interface ImportUndoResult {
  removed: number;
  /** Transactions whose name, notes or category went back to what they were before the import. */
  metadataRestored?: number;
  /** Ones left as they are now, because they changed after the import. */
  metadataKept?: number;
}

/**
 * One saved file layout: how a CSV's columns map to transactions, stored
 * under its header signature when an import with it is saved.
 */
export interface ImportMapping {
  signature: string;
  /** The file name of the import that first saved it. */
  name: string;
  /** The account its rows went to last time; null when none or that account was removed. */
  accountId: Id | null;
  mapping: CsvMapping;
  /** When an import last saved with it. */
  updatedAt: IsoDateTime;
}

/** GET /v1/import-mappings: saved file layouts, most recently used first. */
export interface ImportMappingsResponse {
  mappings: ImportMapping[];
}

// ---------------------------------------------------------------------------
// Manual accounts (POST /v1/accounts/manual)
// ---------------------------------------------------------------------------

/** Every type the route accepts. Cash has its own route, POST /v1/accounts/cash. */
export const MANUAL_ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit_card',
  'brokerage',
  'retirement',
  'crypto',
  'loan',
  'mortgage',
  'property',
  'vehicle',
  'other_asset',
  'other_liability',
] as const satisfies readonly Account['type'][];

export type ManualAccountType = (typeof MANUAL_ACCOUNT_TYPES)[number];

/** A balance someone read off a statement in the past. Never a transaction. */
export interface ManualOpeningBalance {
  amount: MinorUnits;
  date: LocalDate;
}

/** The balance now, with the moment it was true. */
export interface ManualCurrentBalance {
  amount: MinorUnits;
  /** ISO UTC timestamp ending in Z. */
  asOf: IsoDateTime;
}

/**
 * POST /v1/accounts/manual: an account with no connection, kept by hand and
 * by statement imports. Unknown keys are refused.
 *
 * Amounts are signed minor units in the account's currency, with the
 * `Account.balance` signs: what is held for an asset, what is owed (as a
 * positive number) for a liability.
 */
export interface ManualAccountRequest {
  /**
   * 1 to 200 letters, digits, underscores or hyphens. Made once per account
   * being created and kept with the request until the outcome is known: a
   * retry sends the same key and the same body, and gets the same account.
   */
  idempotencyKey: string;
  /** 1 to 100 characters after trimming. A name is a label; it never identifies an account. */
  name: string;
  type: ManualAccountType;
  currency: CurrencyCode;
  /** For example 'nre', 'nro', 'demat', '401k'. Null or left out for none. */
  subtype?: string | null;
  openingBalance?: ManualOpeningBalance | null;
  /** Required. Null means the balance is not known, which is different from zero. */
  currentBalance: ManualCurrentBalance | null;
  /** Defaults to true with a current balance, false without. True without one is refused. */
  includeInNetWorth?: boolean;
}

/** Where a hand-made account's balance came from. */
export interface ManualBalanceInfo {
  /**
   * False: nobody has said what the balance is. `Account.balance` and
   * `balanceAsOf` then hold placeholders (0 and the creation time) and must
   * be shown as unknown, never as zero.
   */
  currentKnown: boolean;
  openingBalance: ManualOpeningBalance | null;
}

/** An account as GET /v1/accounts and GET /v1/dataset return it. */
export interface AccountWithManualBalance extends Account {
  /** Only on accounts made through POST /v1/accounts/manual. */
  manualBalance?: ManualBalanceInfo;
}

/**
 * 201 for a new account, 200 with `replayed: true` when the same key and
 * body were sent before. 409 `idempotency_conflict` when the key was used
 * with other details; 409 `account_missing` when the key's account is gone.
 */
export interface ManualAccountResponse {
  account: AccountWithManualBalance;
  replayed: boolean;
}

// ---------------------------------------------------------------------------
// Account editing and removal (unconnected accounts), cash entry deletion
// ---------------------------------------------------------------------------

/**
 * GET /v1/accounts/:id and the 200 of PATCH /v1/accounts/:id. `version` is an
 * opaque 64-hex token for the whole account state; keep it with the form's
 * values and send it back as `expectedVersion`.
 */
export interface AccountDetailResponse {
  account: AccountWithManualBalance;
  version: string;
}

/**
 * PATCH /v1/accounts/:id. At least one change besides `expectedVersion`;
 * omitted keys keep their values; unknown keys are refused. Only for accounts
 * with no `connectionId` and no `externalId` (409 `account_connected`).
 * Cash cannot change to or from another kind, and an account with holdings or
 * investment activity cannot change kind (409 `account_kind_conflict`). A
 * stale version or a change during the write is 409 `account_changed`.
 */
export interface AccountPatchRequest {
  expectedVersion: string;
  /** Trimmed, 1 to 100 characters. */
  name?: string;
  type?: Account['type'];
  /**
   * Null means unknown; it forces the account out of net worth (sending
   * `includeInNetWorth: true` with it is refused). Omitting
   * `includeInNetWorth` keeps the current switch, also when unknown becomes known.
   */
  currentBalance?: ManualCurrentBalance | null;
  includeInNetWorth?: boolean;
  /**
   * Only true is accepted, on a visible cash wallet with no connection: it
   * becomes the wallet for quick cash entries in its currency, and the
   * Worker clears the mark on the old one (read the accounts again to see it).
   */
  isDefaultCash?: true;
  /**
   * A balance that was true on a past day, in minor units, or null to clear
   * it. The current balance stays as it is; on a shared date the current
   * reading wins. Dates after today are refused.
   */
  openingBalance?: ManualOpeningBalance | null;
}

/** Why GET /v1/accounts/:id/deletion-preview says an account cannot be removed. */
export type AccountDeletionBlocker =
  | 'account_connected'
  | 'account_not_empty'
  | 'account_in_use'
  | 'import_in_progress'
  | 'account_delete_too_large';

/** Counts include split rows, hidden records, disabled rules and cancelled recurring items. */
export interface AccountDeletionCounts {
  transactions: number;
  balanceSnapshots: number;
  holdings: number;
  investmentActivities: number;
  recurringItems: number;
  goals: number;
  rules: number;
  /** Imports that point at the account; detached on removal, never deleted. */
  imports: number;
  /** Saved layouts that point at the account; detached on removal. */
  savedLayouts: number;
  /** Imports being saved right now, across the whole database. */
  savingImports: number;
}

/**
 * Null for a non-cash account. For cash: where quick cash entries and ATM
 * cash go after the removal, or that a new wallet is made on the next use.
 */
export interface DefaultCashAfterDeletion {
  wasDefault: boolean;
  nextAccountId: Id | null;
  createsOnNextUse: boolean;
}

/** GET /v1/accounts/:id/deletion-preview. Changes nothing; a blocked preview is still 200. */
export interface AccountDeletionPreview {
  accountId: Id;
  account: AccountWithManualBalance;
  /** Opaque 64-hex token DELETE needs. It does not reserve or lock the account. */
  previewToken: string;
  allowed: boolean;
  blockers: AccountDeletionBlocker[];
  counts: AccountDeletionCounts;
  /** What removal would do if allowed, not work already done. */
  removes: { accounts: 1; balanceSnapshots: number; manualBalance: boolean };
  detaches: { imports: number; savedLayouts: number };
  defaultCash: DefaultCashAfterDeletion | null;
}

/**
 * DELETE /v1/accounts/:id. 409 `account_delete_refused` when a blocker is
 * present; 409 `account_changed` when the token is stale. No undo.
 */
export interface AccountDeleteRequest {
  previewToken: string;
}

export interface AccountDeleteResponse {
  deletedAccountId: Id;
  defaultCash: DefaultCashAfterDeletion | null;
}

/**
 * DELETE /v1/transactions/:id: a hand-entered cash entry only. 409
 * `cash_delete_refused` (not eligible), `cash_balance_unknown` (set the cash
 * balance first), `cash_balance_overflow`, `account_changed`.
 */
export interface CashTransactionDeleteResponse {
  deletedTransactionId: Id;
  /** Signed amount subtracted from the cash balance (0 for unknown or reset balances). */
  reversedBalanceAmount: MinorUnits;
  account: AccountWithManualBalance;
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

/** POST /v1/receipts (multipart: file, transactionId?) */
export interface ReceiptResponse {
  receipt: Receipt;
  /** Best transaction match, when one was found. */
  match: ReceiptMatch | null;
  /** Other close candidates the user can pick. */
  candidates: ReceiptMatch[];
  /** Only when the upload carried a key: true when this answers an earlier send of it. */
  replayed?: boolean;
}

export interface ReceiptMatch {
  transactionId: Id;
  score: number;
  /** Plain-language reason ("same amount, 1 day apart, merchant matches"). */
  reason: string;
}

/** POST /v1/receipts/:id/attach */
export interface ReceiptAttachRequest {
  transactionId: Id;
}

/** 200 of POST /v1/receipts/:id/attach. 409 `account_changed` when the transaction went away meanwhile. */
export interface ReceiptAttachResponse {
  receipt: Receipt;
}

/** POST /v1/receipts/:id/split: split the matched transaction by line items. */
export interface ReceiptSplitRequest {
  idempotencyKey: string;
}

// ---------------------------------------------------------------------------
// FX, AI, settings
// ---------------------------------------------------------------------------

/** GET /v1/fx/latest?base=USD&quote=INR */
export interface FxLatestResponse {
  base: CurrencyCode;
  quote: CurrencyCode;
  rate: number | null;
  /** When the provider published it. Show next to converted totals. */
  asOf: IsoDateTime | null;
  source: FxRate['source'] | null;
}

/**
 * POST /v1/fx/refresh: fetches the latest rates now. Each number is how many
 * rates that source stored (written again if already there). 0 when the
 * source has no key, could not be reached or answered with an error; the
 * Worker does not say which.
 */
export type FxSourceStatus =
  'ok' | 'not_configured' | 'unavailable' | 'invalid_response' | 'storage_error';

/** How one rate source did on a refresh. */
export interface FxSourceResult {
  status: FxSourceStatus;
  /** Rates received from the source. */
  received: number;
  /** Rows that changed. */
  changed: number;
  httpStatus?: number;
}

/**
 * The two counts are rows changed per source; a working refresh can change
 * none. 503 `fx_refresh_failed` (with the same body) when neither source worked.
 */
export interface FxRefreshResponse {
  openExchangeRates: number;
  frankfurter: number;
  sources?: Partial<Record<'openExchangeRates' | 'frankfurter', FxSourceResult>>;
}

/** GET /v1/fx/rates?from&to */
export interface FxRatesResponse {
  rates: FxRate[];
}

/**
 * GET /v1/fx/backfill/progress?quotes=INR,EUR (Codex's #60). How far the
 * nightly ECB backfill has verified each currency against USD. `target` is the
 * oldest saved transaction through yesterday (UTC), null when nothing is old
 * enough. Up to 32 quotes per call; 400 `invalid_fx_quotes` otherwise.
 */
export interface FxBackfillProgressResponse {
  base: 'USD';
  source: 'frankfurter_ecb';
  target: { from: LocalDate; through: LocalDate } | null;
  quotes: FxBackfillQuoteProgress[];
}
export interface FxBackfillQuoteProgress {
  quote: CurrencyCode;
  verified: { from: LocalDate; through: LocalDate } | null;
  status: 'caught_up' | 'partial' | 'unverified' | 'no_history' | 'base';
}

/** GET /v1/settings, PATCH /v1/settings */
export type SettingsResponse = Settings;

export type SettingsPatchRequest = Partial<Omit<Settings, 'moneyPolicies'>> & {
  moneyPolicies?: Partial<MoneyPolicies>;
};

/** GET /v1/ai/status */
export interface AiStatusResponse {
  enabled: boolean;
  provider: AiProvider;
  /** Which providers have their key or binding set up on the Worker. */
  configured: Record<AiProvider, boolean>;
  /** Calls finished today plus calls still running (Codex's #69). */
  workersAiCallsToday: number;
  workersAiDailyLimit: number;
  /** Where each service's key is kept. A backend from before keys could be saved in the app leaves this out, and the next two. */
  keys?: Partial<Record<AiProvider, AiKeySource>>;
  /** The ChatGPT plan linked to this backend, null when none is. Left out by a backend that can't link one. */
  plan?: AiPlan | null;
  /** What answers you now, by id. */
  model?: string;
  /** null: the service in use has no such setting, or decides by itself. */
  thinking?: ThinkingLevel | null;
}

/** Saved in the app, or set as a secret when the backend was released. */
export type AiKeySource = 'app' | 'backend';

/** A ChatGPT plan (Plus, Pro) that pays for what is asked here, within its own limits. */
export interface AiPlan {
  /** The email address of the account it belongs to, when OpenAI gave one. */
  account: string | null;
  linkedAt: string;
  /** OpenAI ended the link: after a month without use, or because access was taken back there. */
  ended: boolean;
}

/** POST /v1/ai/plan/start */
export interface AiPlanStartRequest {
  /** Where the app itself waits for the browser to come back, when it can. */
  port?: number;
}

export interface AiPlanStartResponse {
  /** OpenAI's page to sign in on. */
  url: string;
  /** How the address begins that the browser ends on. */
  returnsTo: string;
}

/** POST /v1/ai/plan/finish, answered with AiStatusResponse */
export interface AiPlanFinishRequest {
  /** The whole address the browser ended on. */
  address: string;
}

/** DELETE /v1/ai/plan */
export interface AiPlanEndResponse {
  status: AiStatusResponse;
  /** False when OpenAI could not be told that the link is over. */
  told: boolean;
}

export interface AiModel {
  id: string;
  name: string;
  /** The levels it takes; null when its service doesn't say. */
  thinking: ThinkingLevel[] | null;
  /** What sets it apart, in a few words. */
  note?: string;
}

/** GET /v1/ai/models?provider= */
export interface AiModelsResponse {
  provider: AiProvider;
  /** The id used when none is picked. */
  usual: string;
  /** What the service offers this key, best first where it can be told. */
  models: AiModel[];
}

/** PUT /v1/ai/keys/:provider. The key is tried on its service before it is kept, and never sent back. */
export interface AiKeyRequest {
  key: string;
  /** The web address of another service (openai_compatible only). */
  address?: string;
}

/** What to try: a service, and the model and level for it when they are not the usual ones. */
export interface AiTryRequest extends AiChoice {
  provider: AiProvider;
}

/**
 * With a 503 `ai_unavailable`, as `trouble`: what the app can offer a button
 * for. plan_limit: what the linked ChatGPT plan allows is used up.
 */
export type AiTrouble = 'plan_limit';

/** POST /v1/ai/try: a plain question and a practice page, to see whether the model answers, how fast, and whether it can press buttons. */
export interface AiTryResponse {
  model: string;
  /** The level it really used: a model that doesn't take the one you picked gets the next lower one. */
  thinking: ThinkingLevel | null;
  /** How long one look at the practice page took. */
  seconds: number;
  /** It pressed the right button. */
  passed: boolean;
  /** It answered a plain question right. Not there from a backend released before it was asked one. */
  answers?: boolean;
  /** What it did in place of pressing the button, to follow "it": 'closed the form'. */
  did?: string | null;
}

/** POST /v1/ai/jobs/:job (categorize, merchants, recurring, alerts, recap) */
export interface AiJobResponse {
  job: string;
  /** Rows changed or items created. */
  changed: number;
  /** True when the job used the AI provider (false: rules and heuristics only). */
  usedAi: boolean;
  note: string | null;
}

/** One earlier turn of an Ask AI conversation (Codex's #73). */
export interface AskHistoryTurn {
  /** 3 to 500 characters. */
  question: string;
  /** 1 to 4000 characters. */
  answer: string;
}

/** One thing the AI had the backend look up to answer a question. */
export interface AskLookup {
  /** For people: 'Transactions with "costco", 2026'. */
  label: string;
  /** What was found, as the AI reads it. */
  found: string;
  /** The transactions behind it, to open them in the list. */
  filter?: Partial<TransactionFilter>;
}

/**
 * POST /v1/ai/ask. `history` holds up to 5 earlier turns, oldest first, with
 * at most 8000 characters in all, so the AI can answer a follow-up.
 *
 * With `looked`, empty the first time, the AI may look things up before it
 * answers. Every round is a request of its own: when the answer brings new
 * look-ups, send the question again with all of them so far.
 */
export interface AskRequest {
  question: string;
  history?: AskHistoryTurn[];
  looked?: Pick<AskLookup, 'label' | 'found'>[];
}

export interface AskResponse {
  /** Empty when `looked` has something: the answer comes once that is sent back. */
  answer: string;
  looked?: AskLookup[];
}

/** One thing the assistant does on the page in front of you. */
export interface AssistantStep {
  do: 'tap' | 'type' | 'enter' | 'open' | 'back' | 'scroll' | 'wait';
  /** The number of the control on the page, for tap, type and enter. */
  on: number | null;
  /** What to type, the id of the page to open, or "up" or "down" for scroll. */
  text: string | null;
}

/**
 * POST /v1/assistant/step: the next steps towards what was asked, worked out
 * from the page in front. The app carries them out and asks again with the
 * page as it is then.
 */
export interface AssistantStepRequest {
  /** What you asked for, in your words. */
  goal: string;
  /** What happened so far, oldest first. */
  log: string[];
  /** The requests before this one and how each ended, oldest first, so "that" and "again" mean something. */
  before?: { goal: string; ended: string }[];
  page: { title: string; sheet: boolean; text: string };
  /** The pages it can open. */
  places: { id: string; about: string }[];
  /** Your own day and time, such as "Friday 2026-12-25, 14:05". */
  now: string;
}

export interface AssistantStepResponse {
  /** `ask` waits for an answer, `done` and `stuck` end it. */
  status: 'working' | 'ask' | 'done' | 'stuck';
  /** Shown to you: what it is doing, its question, or how it ended. */
  say: string;
  /** Answers to pick from when it asks. */
  choices: string[];
  steps: AssistantStep[];
}

/**
 * `money_back`: money you said would come back for a purchase isn't there after 30 days.
 * `backup`: ten days without a backup.
 */
export type AlertType = 'duplicate' | 'unusual' | 'price_increase' | 'money_back' | 'backup';

export interface Alert {
  id: Id;
  type: AlertType;
  transactionId: Id | null;
  recurringId: Id | null;
  message: string;
  amount: MinorUnits | null;
  currency: CurrencyCode | null;
  createdAt: IsoDateTime;
  dismissedAt: IsoDateTime | null;
}

/** GET /v1/alerts?dismissed&cursor&limit: 100 a page at most, `nextCursor` for the next. */
export interface AlertsResponse {
  alerts: Alert[];
  nextCursor?: string | null;
}

/** GET /v1/recaps?kind=weekly|monthly (newest first). Session C's recap screens read these. */
export interface RecapsResponse {
  recaps: Recap[];
}

/** GET /v1/recurring */
export interface RecurringResponse {
  recurring: RecurringItem[];
}

/** POST /v1/transfer-links/run */
export interface MatchRunResponse {
  linked: number;
  suggested: number;
}

/**
 * POST /v1/mcp/clients: an OAuth client for an assistant that cannot
 * register itself with the MCP server. `name` is 1 to 100 characters and
 * `redirectUris` holds 1 to 5 URLs. No retry key.
 */
export interface McpClientRequest {
  name: string;
  redirectUris: string[];
  /**
   * Optional retry key: 1 to 200 ASCII letters, digits, underscores or
   * hyphens, made once per action and sent again only with the same body.
   */
  idempotencyKey?: string;
}

/**
 * 201 of POST /v1/mcp/clients. The secret is shown this once; the Worker
 * keeps only a hash of it. 503 `not_configured` when OAuth is not available.
 */
export interface McpClientResponse {
  clientId: string;
  /** Null on a replay (`replayed: true`): the secret is only ever shown once. */
  clientSecret: string | null;
  replayed?: boolean;
}

// ---- History sources: which of Monefy or the bank owns each account and date ----
// GET/POST/PUT /v1/history-policy and /v1/history-policy/bank-reviews (Codex, PRs #35 and #36).

/** One account's configuration. No entry means it inherits the default with no months. */
export type HistoryAccountConfig =
  | { accountId: Id; mode: 'default'; replacementMonths: string[] }
  | { accountId: Id; mode: 'custom'; cutoff: LocalDate; replacementMonths: string[] }
  | { accountId: Id; mode: 'monefy_only' };

export interface HistoryPolicy {
  /** First bank-owned day. Null only when no policy was ever saved (version 0). */
  defaultCutoff: LocalDate | null;
  accounts: HistoryAccountConfig[];
}

export interface SourcePeriod {
  source: 'monefy' | 'bank' | 'independent';
  /** Inclusive; null is unbounded. */
  from: LocalDate | null;
  to: LocalDate | null;
}

export interface AccountHistory {
  accountId: Id;
  effective: null | {
    cutoff: LocalDate | null;
    /** "YYYY-MM" months before the cutoff that the bank owns. */
    replacementMonths: string[];
    origin: 'default' | 'custom' | 'monefy_only';
  };
  periods: SourcePeriod[];
  /** Never certifies completeness. */
  coverage: { status: 'unknown' | 'unavailable'; complete: false; message: string };
}

/** GET /v1/history-policy */
export interface HistoryRead {
  version: number;
  policy: HistoryPolicy;
  accounts: AccountHistory[];
}

/** POST /v1/history-policy/preview: `{ policy }` */
export interface HistoryPolicyPreviewRequest {
  policy: HistoryPolicy;
}

/** 200 of POST /v1/history-policy/preview, also when `allowed` is false. */
export interface PolicyPreview {
  expectedVersion: number;
  policy: HistoryPolicy;
  previewToken: string;
  allowed: boolean;
  conflicts: {
    accountId: Id;
    transactionId: Id;
    importId: Id | null;
    reason: 'monefy_in_bank_period' | 'bank_in_monefy_period';
  }[];
  boundaryCandidates: { bankTransactionId: Id; monefyTransactionIds: Id[] }[];
  pendingBankReviews: number;
  accounts: AccountHistory[];
  warnings: string[];
}

/** PUT /v1/history-policy */
export interface HistoryPolicySaveRequest {
  policy: HistoryPolicy;
  expectedVersion: number;
  previewToken: string;
}

/** 200 of PUT /v1/history-policy */
export type HistoryPolicySaveResponse = HistoryRead & { replayed: boolean };

export interface BankHistoryReview {
  id: Id;
  status: 'pending' | 'kept' | 'skipped' | 'obsolete';
  /** The proposed bank row, not necessarily saved. */
  transaction: Transaction;
  /** The saved row a correction would change. */
  existingTransaction: Transaction | null;
  /** Monefy rows that may be the same purchase, at this read. */
  candidates: Transaction[];
  /** The current policy and account still allow keeping it. */
  eligible: boolean;
  previewToken: string;
}

/** GET /v1/history-policy/bank-reviews (pending only) */
export interface BankHistoryReviewsResponse {
  reviews: BankHistoryReview[];
}

/** GET /v1/history-policy/bank-reviews/:id */
export interface BankHistoryReviewResponse {
  review: BankHistoryReview;
}

/** POST /v1/history-policy/bank-reviews/:id */
export interface BankHistoryDecisionRequest {
  previewToken: string;
  decision: 'keep' | 'skip';
}

export interface BankHistoryDecisionResponse {
  id: Id;
  decision: 'keep' | 'skip';
  /** The saved transaction for keep; null for skip. */
  transactionId: Id | null;
  replayed: boolean;
}

/** `preview.historyPolicy` of a Monefy import, or a statement into a governed account, under an active policy. */
export interface ImportHistoryPolicyInfo {
  version: number;
  excludedCount: number;
  /**
   * A Monefy file: rows on dates the bank owns (`bank_cutoff`, `replacement_month`).
   * A bank statement: rows on dates Monefy owns (`monefy_period`).
   */
  excludedRows: (ImportPreviewRow & {
    exclusionReason: 'bank_cutoff' | 'replacement_month' | 'monefy_period';
  })[];
  /** Positive totals in original minor units. */
  excludedTotals: {
    accountId: Id;
    currency: CurrencyCode;
    count: number;
    inflow: MinorUnits;
    outflow: MinorUnits;
  }[];
  accounts: { accountId: Id; periods: SourcePeriod[] }[];
}

/** `summary.historyPolicy` of POST /v1/connections/:id/sync. */
export interface SyncHistoryPolicySummary {
  version: number;
  /** Rows of this provider response left out by the policy (not deleted rows). */
  excluded: number;
  /** Bank rows waiting for review after this batch. */
  pendingReview: number;
  skippedByReview: number;
  coverage: 'unknown';
}

/** Error codes of the history-policy routes and the import commit under a policy. */
export type HistoryErrorCode =
  | 'history_transition_conflict'
  | 'history_policy_changed'
  | 'history_review_resolved'
  | 'history_review_changed'
  | 'history_transaction_excluded';

// ---- Goals: PUT /v1/goals/:id and DELETE /v1/goals/:id ----

/**
 * PUT /v1/goals/:id makes or replaces the goal under the id the app chose
 * (letters, digits, _ and -), so the same request sent again after a lost
 * answer changes nothing twice. The last save wins.
 */
export type GoalSaveRequest = Omit<Goal, 'id'>;

/** 201 when made, 200 when replaced. */
export interface GoalSaveResponse {
  goal: Goal;
  created: boolean;
}

/** DELETE /v1/goals/:id: the same answer shape whether or not it was there. */
export interface GoalDeleteResponse {
  deleted: boolean;
}

// ---- Bills and subscriptions by hand: POST /v1/recurring, DELETE /v1/recurring/:id ----

/**
 * POST /v1/recurring: one added by hand, under an id the app chose. Bills
 * and subscriptions have `expectedAmount` below 0, income above 0. The same
 * request sent again answers with the saved item (`created: false`).
 */
export interface RecurringCreateRequest {
  id: Id;
  name: string;
  kind: 'bill' | 'subscription' | 'income';
  frequency: RecurringItem['frequency'];
  expectedAmount: MinorUnits;
  currency: CurrencyCode;
  accountId: Id | null;
  categoryId: Id | null;
  nextDueDate: LocalDate | null;
  isVariable: boolean;
}

/** 201 when made, 200 when it was there already. */
export interface RecurringCreateResponse {
  recurring: RecurringItem;
  created: boolean;
}

/**
 * PATCH /v1/recurring/:id: what changed about a bill, subscription or pay. How
 * often it comes holds for good; an amount or a date until the next charge.
 * `matches` is the list of names left after taking some away.
 */
export type RecurringEditRequest = BillFields & { matches?: ChargeMatch[] };

/** POST /v1/recurring/:id/charges ties a transaction to it; `alike` brings others like it along. */
export interface RecurringChargeRequest {
  transactionId: Id;
  alike: Alike;
}

/** Answers PATCH, POST .../charges and DELETE .../charges/:transactionId. */
export interface RecurringChangeResponse {
  recurring: RecurringItem;
  /** The transactions that changed with it. An older Worker leaves this out of a PATCH. */
  transactions?: Transaction[];
  /** The bill a charge was moved from. */
  left?: RecurringItem;
}

/** DELETE /v1/recurring/:id: also clears it from its transactions. */
export interface RecurringDeleteResponse {
  deleted: boolean;
}

// ---- Tags: PUT /v1/tags/:id ----

/** Makes or renames a tag under an id the app chose. 409 `tag_exists` for a name in use (any case). */
export interface TagSaveRequest {
  name: string;
  color: ColorSlot;
}

export interface TagSaveResponse {
  tag: Tag;
  created: boolean;
}

// ---- Connected AI assistants: GET and DELETE /v1/mcp/clients ----

export interface McpClientSummary {
  clientId: string;
  name: string | null;
  /** Hosts of its redirect addresses, to tell assistants apart. */
  redirectHosts: string[];
  registeredAt: IsoDateTime | null;
  /** It holds a grant now (it was allowed with the owner password). */
  connected: boolean;
  connectedAt: IsoDateTime | null;
  scopes: string[];
}

export interface McpClientsResponse {
  clients: McpClientSummary[];
}

/** DELETE /v1/mcp/clients/:id: also revokes its grants. An access token it holds lasts up to an hour. */
export interface McpClientDeleteResponse {
  deleted: boolean;
}

/** GET /v1/receipts/:id/candidates: as scored at upload, best first (at most 5); nothing changes. */
export interface ReceiptCandidatesResponse {
  candidates: ReceiptMatch[];
}

// ---- Merging categories; deleting and merging tags ----

/** POST /v1/categories/:id/merge: everything in the category moves to `into`, then it is deleted. */
export interface CategoryMergeRequest {
  into: Id;
}

/** Counts of what the merge changed. */
export interface CategoryMergeResponse {
  merged: true;
  transactions: number;
  budgets: number;
  /** Budgets dropped: the target had one that month in another currency. */
  budgetsDropped: number;
  rules: number;
  recurring: number;
  receipts: number;
}

/** POST /v1/tags/:id/merge */
export interface TagMergeRequest {
  into: Id;
}

export interface TagMergeResponse {
  merged: true;
  transactions: number;
  rules: number;
}

/** DELETE /v1/tags/:id: a rule left with no action is turned off. */
export interface TagDeleteResponse {
  deleted: boolean;
  transactions: number;
  rules: number;
}

// ---- Fetch one replacement month from the bank (Codex, PR #41) ----
// POST /v1/history-policy/backfill/preview and /commit. Sophtron and SimpleFIN
// only; the month must be a saved replacement month that is already over.

/** POST /v1/history-policy/backfill/preview */
export interface BankBackfillRequest {
  accountId: Id;
  /** "YYYY-MM" */
  month: string;
}

/** POST /v1/history-policy/backfill/commit: the preview's own token. */
export interface BankBackfillCommitRequest extends BankBackfillRequest {
  previewToken: string;
}

/**
 * What happens to a provider row: only `new` rows are added. `existing` is
 * already saved from this connection, `bank_review` was held or decided in
 * Bank reviews, `possible_duplicate` looks like a row already in the
 * account, `currency_mismatch` is not in the account's currency.
 */
export type BankBackfillDisposition =
  'new' | 'existing' | 'possible_duplicate' | 'bank_review' | 'currency_mismatch';

export interface BankBackfillRow {
  externalId: string;
  date: LocalDate;
  /** Signed minor units (the model's sign rule). */
  amount: MinorUnits;
  currency: CurrencyCode;
  /** The provider's description. */
  name: string;
  disposition: BankBackfillDisposition;
}

/** 200 of both routes. `added` is 0 for a preview. */
export interface BankBackfillResponse {
  accountId: Id;
  month: string;
  /** Never certifies that the month is complete. */
  coverage: 'unknown';
  rows: BankBackfillRow[];
  previewToken: string;
  added: number;
}

/** Error codes of the backfill routes (besides the usual provider ones). */
export type BankBackfillErrorCode =
  | 'invalid_backfill_month'
  | 'unsupported_backfill'
  | 'backfill_unavailable'
  | 'backfill_changed'
  | 'backfill_too_large'
  | 'history_policy_changed';

/** GET /v1/status: the commit the Worker runs and how its scheduled work is going. */
export interface WorkerStatusResponse {
  /** The commit the Worker was released from; null when the deploy did not record one. */
  release: string | null;
  /** The Worker's clock, ISO UTC. */
  now: string;
  nightly: {
    /** The night the jobs last worked on ("YYYY-MM-DD"); null before their first run. */
    day: LocalDate | null;
    /** The step they are at; "done" once that night's jobs finished. */
    phase: string | null;
    /** A step is running right now. */
    running: boolean;
  };
  rates: {
    /** The newest day that has an exchange rate. */
    newestDate: LocalDate | null;
    /** The time of the newest rate, ISO UTC. */
    asOf: string | null;
  };
  /**
   * The newest verified backup and the GitHub run that holds it; null when none is
   * known. A Worker from before weekly backups leaves the field out.
   */
  backup?: { at: IsoDateTime; run: string | null } | null;
}

export * from './link';
export * from './passes';
export * from './two-step';
export * from './changes';
export * from './problems';

// ---------------------------------------------------------------------------
// Zerodha Console tradebook (POST /v1/accounts/:id/zerodha-tradebook/...)
// ---------------------------------------------------------------------------

/** One fill the tradebook would add, as the preview shows it. */
export interface ZerodhaTradebookExample {
  date: LocalDate;
  symbol: string;
  type: InvestmentActivityType;
  quantity: DecimalString | null;
  price: DecimalString | null;
  /** Gross INR in minor units, without brokerage charges. */
  amount: MinorUnits;
}

/** What a commit returns: the counts and any warnings. */
export interface ZerodhaTradebookResult {
  /** Rows read from the file. */
  rows: number;
  /** Fills your Worker already had. */
  duplicates: number;
  /** Fills that are (or would be) added. */
  added: number;
  warnings: string[];
}

/** What a preview returns; send `previewToken` with the same file to commit. */
export interface ZerodhaTradebookPreview extends ZerodhaTradebookResult {
  previewToken: string;
  /** Up to ten of the fills that would be added. */
  examples: ZerodhaTradebookExample[];
}
export * from './orders';
