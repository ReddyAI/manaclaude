/**
 * Account linking (session E2): request and response types for /v1/link/*.
 * Every response holds ids, statuses and names only. Bank passwords, tokens,
 * API keys and access URLs go in, are stored encrypted by the Worker, and are
 * never sent back.
 */
import type { AccountType } from '../model/account';
import type { CurrencyCode, Id, LocalDate } from '../model/common';
import type { Connection, ConnectionStatus } from '../model/connector';

export type LinkKind = 'bank' | 'brokerage' | 'crypto';

export interface LinkConnectorOption {
  id: string;
  name: string;
  /** The Worker has the app-level keys this connector needs (never their values). */
  configured: boolean;
  /** Why it can't be used right now, in plain words; null when it can. */
  blockedReason: string | null;
  slots: { total: number | null; used: number; left: number | null; lifetime: boolean };
}

/** GET /v1/link/options */
export interface LinkOptionsResponse {
  /**
   * Connector ids in the order to try them, per kind. `property` (RentCast,
   * Realie) is left out by Workers from before it was added.
   */
  order: Record<LinkKind, string[]> & { property?: string[] };
  connectors: LinkConnectorOption[];
  /** Plaid stays off until the owner turns it on (PLAID_LINK_ENABLED). */
  plaidEnabled: boolean;
  /** CREDENTIALS_SECRET is set, so logins can be saved. */
  credentialsReady: boolean;
}

/** The answer of every flow that ends with a saved login. */
export interface LinkDoneResponse {
  connectionIds: Id[];
  /** True when an existing connection was repaired (same id, same accounts, no new slot). */
  repaired: boolean;
}

/** POST /v1/link/sophtron/institutions */
export interface SophtronInstitutionsRequest {
  query: string;
}
export interface SophtronInstitutionsResponse {
  institutions: { id: string; name: string; url: string | null }[];
}

/**
 * POST /v1/link/sophtron/start. A new login sends the bank's sign-in details
 * once. A repair sends `connectionId` and either `refresh: true` (answer the
 * bank's question again, same login) or new sign-in details.
 */
export interface SophtronStartRequest {
  institutionId?: string;
  institutionName?: string;
  username?: string;
  password?: string;
  pin?: string;
  connectionId?: Id;
  refresh?: boolean;
  /** Pause syncing until the provider's accounts are matched to existing ones (Codex's #56). */
  reviewAccounts?: boolean;
  /**
   * Optional retry key (1 to 200 ASCII letters, digits, underscores or
   * hyphens). A retry with the same key recovers the same link instead of
   * starting a second login. Changed login details need a new key.
   */
  idempotencyKey?: string;
}

export interface LinkChallenge {
  securityQuestions: string[];
  tokenMethods: string[];
  tokenSent: boolean;
  tokenRead: string | null;
  captchaImage: string | null;
}

/** POST /v1/link/sophtron/start and GET /v1/link/sophtron/:linkId */
export interface SophtronLinkStatus {
  linkId: Id;
  status: 'pending' | 'mfa' | 'done' | 'failed';
  challenge?: LinkChallenge;
  message?: string;
  connectionIds?: Id[];
  repaired?: boolean;
}

/** POST /v1/link/sophtron/:linkId/answer. Each answer may carry its own `idempotencyKey`. */
export type SophtronAnswerRequest = (
  | { type: 'security_answer'; answers: string[] }
  | { type: 'token_choice'; choice: string }
  | { type: 'token_input'; code: string }
  | { type: 'verify_phone' }
  | { type: 'captcha'; text: string }
) & { idempotencyKey?: string };

/** POST /v1/link/simplefin */
export interface SimplefinLinkRequest {
  setupToken: string;
  connectionId?: Id;
  /** Pause syncing until the provider's accounts are matched to existing ones (Codex's #56). */
  reviewAccounts?: boolean;
}

/** POST /v1/link/snaptrade/start and /v1/link/zerodha_kite/start */
export interface BrowserLinkRequest {
  connectionId?: Id;
  /** Where the browser goes when it is done: billionaire://... on the phone, the web app's address on the web. */
  returnUrl?: string;
}
export interface BrowserLinkResponse {
  linkId: Id;
  /** Open this in a browser (the SnapTrade portal, the Kite login page). */
  url: string;
}

/**
 * GET /v1/link/snaptrade/:linkId (Codex's #64). `returned` means SnapTrade's
 * signed callback came back; the completion POST can go ahead. `done` carries
 * the saved completion, which a repeated POST answers again with 200.
 * `result_unavailable` is a done session from before the result was saved.
 * Unknown or expired sessions are 404.
 */
export interface SnaptradeLinkStatus {
  linkId: Id;
  status: 'pending' | 'returned' | 'done' | 'failed' | 'result_unavailable';
  completion: { connectionIds: Id[]; repaired: boolean } | null;
}

/** POST /v1/link/plaid/link-token */
export interface PlaidLinkTokenRequest {
  platform: 'android' | 'ios' | 'web';
  connectionId?: Id;
}
export interface PlaidLinkTokenResponse {
  linkToken: string;
  expiration: string | null;
}

/** POST /v1/link/plaid/exchange. Update mode (repair) sends only connectionId. */
export interface PlaidExchangeRequest {
  publicToken?: string;
  institutionName?: string;
  connectionId?: Id;
}

/** Connectors linked with a key or token pasted into the app (POST /v1/link/keys). */
export type KeyConnectorId =
  | 'coinbase'
  | 'wazirx'
  | 'kraken'
  | 'binance'
  | 'coinstats'
  | 'wise'
  | 'ibkr_flex'
  | 'lunch_flow'
  | 'trading212'
  | 'questrade'
  | 'indexa'
  | 'coinspot'
  | 'akahu'
  | 'up'
  | 'redbark'
  | 'monobank'
  | 'fio';

/**
 * POST /v1/link/keys: a read-only key, checked with the provider before it is
 * saved. Answers `LinkDoneResponse`.
 */
export interface KeyLinkRequest {
  connectorId: KeyConnectorId;
  /**
   * The API key; Wise, Up, Monobank, Fio, Indexa: the personal token; IBKR: the
   * Flex token; Questrade: the refresh token; Akahu: the user access token.
   */
  apiKey: string;
  /**
   * The key's secret; CoinStats: the portfolio ID; IBKR: the Flex query ID;
   * Akahu: the app ID token. Connectors whose token is the whole login have none.
   */
  apiSecret?: string;
  /** Binance only, and required there: Binance.US ('us') or Binance.com ('global'). */
  site?: 'us' | 'global';
  connectionId?: Id;
}

/**
 * POST /v1/link/onchain: a public wallet address, no key. One connection per
 * address; the same address twice is 409 `already_linked`. EVM is Ethereum
 * mainnet. Answers `LinkDoneResponse`.
 */
export interface OnchainLinkRequest {
  chain: 'bitcoin' | 'evm' | 'solana' | 'polkadot' | 'cosmos';
  address: string;
  /** Shown as the connection's name; "<Chain> wallet" when left out. */
  name?: string;
  connectionId?: Id;
}

/** Property value providers (POST /v1/link/property). */
export type PropertyValueProvider = 'rentcast' | 'realie';

/**
 * POST /v1/link/property: a US property's address, valued by RentCast or
 * Realie on each sync (at most monthly; each call counts against the
 * provider's free plan). Answers `LinkDoneResponse` (201).
 *
 * - `provider` left out: RentCast when its key is set, else Realie.
 * - `accountId`: an existing property account kept by hand (no connection,
 *   USD) whose value the provider takes over; left out, the first sync adds
 *   a new property account.
 * - 409 `not_configured` when the provider's Worker key is not set;
 *   409 `already_linked` for an address already linked.
 */
export interface PropertyLinkRequest {
  provider?: PropertyValueProvider;
  /** Street line, like "5500 Grand Lake Dr". */
  street: string;
  city?: string;
  /** Two letters, like "TX". */
  state: string;
  zip?: string;
  accountId?: Id;
  connectionId?: Id;
}

/** GET /v1/link/enable_banking/banks?country=DE */
export interface EnableBankingBanksResponse {
  banks: { name: string; country: string; maxConsentDays: number | null }[];
}

/**
 * POST /v1/link/enable_banking/start: answers `BrowserLinkResponse`; open its
 * url. The bank sends the browser to the Worker's callback, which saves the
 * login and goes back to `returnUrl` (or shows a page on the web).
 */
export interface EnableBankingStartRequest extends BrowserLinkRequest {
  /** ISO country code, like "DE" or "GB". */
  country: string;
  /** The bank's name exactly as the banks list gave it. */
  bank: string;
}

/** GET /v1/link/enable_banking/:linkId. `done` carries the saved connection. */
export interface EnableBankingLinkStatus {
  linkId: Id;
  status: 'pending' | 'returned' | 'done' | 'failed';
  completion: LinkDoneResponse | null;
}

/**
 * POST /v1/link/trade_republic/start: the phone number (with its country code)
 * and the 4-digit PIN. The PIN goes to Trade Republic once and is never
 * stored. Trade Republic then sends a 4-digit code to its app or by text.
 */
export interface TradeRepublicStartRequest {
  phoneNumber: string;
  pin: string;
  connectionId?: Id;
  idempotencyKey?: string;
}
export interface TradeRepublicStartResponse {
  linkId: Id;
  /** Where the code went, when Trade Republic says. */
  channel: 'app' | 'sms' | null;
  /** Seconds until the code expires, when Trade Republic says. */
  countdownSeconds: number | null;
}

/** POST /v1/link/trade_republic/:linkId/code. Answers `LinkDoneResponse`. A wrong code can be typed again. */
export interface TradeRepublicCodeRequest {
  code: string;
}

/** POST /v1/connections/:id/sync */
export interface ConnectionSyncResponse {
  connectionId: Id;
  connectorId: string;
  outcome: 'ok' | 'needs_repair' | 'error' | 'skipped';
  /** A long first sync wrote part of its rows: call again. */
  more: boolean;
  status: ConnectionStatus;
  error: string | null;
  summary: {
    accountsCreated: number;
    inserted: number;
    updated: number;
    removed: number;
    remaining: number;
    more: boolean;
  } | null;
  /** Why a sync was skipped; 'account_mapping' waits for the account review (Codex's #56). */
  skippedBecause?: 'disabled' | 'needs_repair' | 'valuation_recent' | 'account_mapping';
}

// ---------------------------------------------------------------------------
// Attaching a SimpleFIN or Sophtron login to accounts that already exist
// (Codex's #56). Start the link with `reviewAccounts: true`; the connection's
// syncs are skipped (`skippedBecause: 'account_mapping'`) until the commit.
// ---------------------------------------------------------------------------

/** One existing account a provider account may take over. */
export interface AccountMappingCandidate {
  accountId: Id;
  name: string;
  institutionName: string | null;
  mask: string | null;
  connectionId: Id | null;
  connectorId: string | null;
  /** The first allowed `syncFrom`: the day after its newest saved entry; null when it has none. */
  earliestSyncFrom: LocalDate | null;
}

export interface AccountMappingProviderAccount {
  providerAccountId: string;
  name: string;
  institutionName: string | null;
  mask: string | null;
  type: AccountType;
  currency: CurrencyCode;
  /** Already linked to an account of this connection: no choice to make. */
  linkedAccountId: Id | null;
  retired: boolean;
  candidates: AccountMappingCandidate[];
}

/** POST /v1/connections/:id/account-mapping/preview (no body) */
export interface AccountMappingPreview {
  connectionId: Id;
  providerAccounts: AccountMappingProviderAccount[];
  previewToken: string;
}

export interface AccountMappingChoice {
  providerAccountId: string;
  accountId: Id;
  /** The provider starts importing on this day. After the account's newest saved entry. */
  syncFrom: LocalDate;
}

/** POST /v1/connections/:id/account-mapping/commit. `mappings: []` attaches nothing. At most 20. */
export interface AccountMappingCommitRequest {
  previewToken: string;
  mappings: AccountMappingChoice[];
}

export interface AccountMappingCommitResponse {
  connectionId: Id;
  mappings: AccountMappingChoice[];
  /** An exact repeat after a lost answer. */
  replayed: boolean;
}

/** GET /v1/connections: the stored connections, each saying whether its account review is waiting. */
export interface ConnectionsListResponse {
  connections: (Connection & { accountMappingPending: boolean })[];
}
