import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

/** Minimal shape of the Workers AI binding that this Worker uses. */
export interface AiBinding {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<unknown>;
  /** Cloudflare's catalog. */
  models?(params?: {
    task?: string;
    per_page?: number;
  }): Promise<{ name: string; properties?: { property_id: string; value: unknown }[] }[]>;
  toMarkdown?(
    files: { name: string; blob: Blob }[],
  ): Promise<{ name: string; mimeType: string; format: string; data?: string; error?: string }[]>;
}

/**
 * Worker bindings, plain vars and secrets. Secrets are set with
 * `wrangler secret put NAME` (production) or `.dev.vars` (local); their names
 * are listed in .dev.vars.example. None of them are ever logged.
 */
export interface Env {
  MAINTENANCE?: DurableObjectNamespace;
  RECOVERY_OPERATOR_TOKEN?: string;
  RELEASE_COMMIT?: string;
  /** Test harness only; omitted from all deployment configurations. */
  MAINTENANCE_TEST_DEFAULT?: string;
  /** Browser tests only: a stand-in for OpenAI on this computer. Ignored unless the sample data may be loaded. */
  CHATGPT_STAND_IN_URL?: string;
  /** Set internally for audited read requests, never a client-controlled header. */
  MAINTENANCE_READ?: boolean;
  DB: D1Database;
  /** Receipt images and the statement vault. */
  FILES: R2Bucket;
  /** Workers AI. */
  AI?: AiBinding;
  /** OAuth grants and tokens for the MCP server. */
  OAUTH_KV?: KVNamespace;
  /** Injected by workers-oauth-provider. */
  OAUTH_PROVIDER?: OAuthHelpers;

  // Secrets
  /** Bearer token the app sends to /v1. With two-step sign-in on it only connects a device. */
  APP_API_TOKEN?: string;
  /** Password Sankar types on the MCP sign-in page. */
  MCP_OWNER_PASSWORD?: string;
  /** Open Exchange Rates app ID. */
  OXR_APP_ID?: string;
  /** Key for the encrypted per-login connector credentials (sync/credentials.ts). */
  CREDENTIALS_SECRET?: string;
  PLAID_CLIENT_ID?: string;
  PLAID_SECRET?: string;
  /** sandbox, development or production. */
  PLAID_ENV?: string;
  SNAPTRADE_CLIENT_ID?: string;
  SNAPTRADE_CONSUMER_KEY?: string;
  SOPHTRON_USER_ID?: string;
  SOPHTRON_ACCESS_KEY?: string;
  KITE_API_KEY?: string;
  KITE_API_SECRET?: string;
  /** Enable Banking application id and its RSA private key (PEM). Set with `wrangler secret put`. */
  ENABLEBANKING_APPLICATION_ID?: string;
  ENABLEBANKING_PRIVATE_KEY?: string;
  /** Closing prices, asked in this order when Yahoo Finance doesn't answer. All optional. */
  TWELVEDATA_API_KEY?: string;
  TIINGO_API_TOKEN?: string;
  EODHD_API_KEY?: string;
  /** Property values. Set with `wrangler secret put`. */
  RENTCAST_API_KEY?: string;
  REALIE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  /** Paid Gemini API key (never the free tier). */
  GEMINI_API_KEY?: string;
  /** Put here for one request from the linked ChatGPT plan (ai/plan.ts), never set on the Worker. */
  CHATGPT_PLAN_TOKEN?: string;
  CHATGPT_PLAN_MODEL?: string;

  // Plain vars (wrangler.toml [vars])
  /** OpenAI-compatible endpoint, for the openai_compatible provider. */
  OPENAI_BASE_URL?: string;
  AI_TEXT_MODEL?: string;
  AI_VISION_MODEL?: string;
  /** Models to use when none is picked in Settings, in place of the ones in ai/provider.ts and ai/cloudflare.ts. */
  ANTHROPIC_MODEL?: string;
  OPENAI_MODEL?: string;
  /** Daily cap on Workers AI calls, to stay inside the free allowance. */
  AI_DAILY_CALL_LIMIT?: string;
  /** "true" lets POST /v1/dev/seed load the invented sample data (local only). */
  ALLOW_SAMPLE_SEED?: string;
  /** Public base URL of this Worker (https://manaclaude-api.<you>.workers.dev). The MCP resource is PUBLIC_URL/mcp. */
  PUBLIC_URL?: string;
  /** Allowed browser origin for the web app (CORS). "*" in local dev. */
  APP_ORIGIN?: string;
  /**
   * "true" lets the app link banks through Plaid. Off by default: the owner
   * asked that nothing calls Plaid, not even its Sandbox, until they say so.
   */
  PLAID_LINK_ENABLED?: string;
  /** OAuth redirect URI registered in Plaid's dashboard, for Plaid Link on the web (optional). */
  PLAID_REDIRECT_URI?: string;
}

export function localSampleSeedEnabled(env: Env): boolean {
  return (
    env.ALLOW_SAMPLE_SEED === 'true' &&
    /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/.test(env.PUBLIC_URL ?? '')
  );
}
