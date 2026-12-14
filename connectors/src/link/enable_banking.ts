import type { ConnectorContext } from '@manaclaude/shared';
import { enableBankingClient } from '../adapters/enable_banking';
import { LinkInputError, ProviderDataError } from '../errors';

/**
 * Enable Banking linking (https://enablebanking.com/docs/api/reference):
 * list the banks (ASPSPs) of one country, start an authorization that sends
 * the person to their bank, and, when the bank sends the browser back with a
 * `code`, turn the code into a session. The session id is the one per-login
 * credential the adapter reads (ENABLEBANKING_SESSION_ID).
 *
 * Every call is signed with the application's key (ENABLEBANKING_APPLICATION_ID
 * and ENABLEBANKING_PRIVATE_KEY, Worker secrets). The redirect URL must also be
 * listed in the application's settings at enablebanking.com.
 */

export interface EnableBankingBank {
  name: string;
  country: string;
  /** The longest consent this bank gives, in days; null when it does not say. */
  maxConsentDays: number | null;
}

/** Consent asked for when the bank does not say its own limit. */
const DEFAULT_CONSENT_DAYS = 90;
/** Never ask for more than this, whatever the bank allows. */
const MAX_CONSENT_DAYS = 180;

interface Aspsp {
  name?: string;
  country?: string;
  psu_types?: string[];
  maximum_consent_validity?: number;
}

export async function listEnableBankingBanks(
  ctx: ConnectorContext,
  country: string,
): Promise<EnableBankingBank[]> {
  const http = await enableBankingClient(ctx, { linking: true });
  const resp = await http.get<{ aspsps?: Aspsp[] }>('/aspsps', {
    country: country.toUpperCase(),
    psu_type: 'personal',
  });
  if (!resp || !Array.isArray(resp.aspsps)) throw new ProviderDataError('Enable Banking', 'banks');
  const out: EnableBankingBank[] = [];
  for (const a of resp.aspsps) {
    if (!a.name || !a.country) continue;
    if (Array.isArray(a.psu_types) && !a.psu_types.includes('personal')) continue;
    const seconds = Number(a.maximum_consent_validity);
    out.push({
      name: a.name,
      country: a.country.toUpperCase(),
      maxConsentDays: Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds / 86_400) : null,
    });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name));
}

/** Starts the bank's consent page. Returns the address to open in the browser. */
export async function startEnableBankingAuth(
  ctx: ConnectorContext,
  input: { bank: string; country: string; redirectUrl: string; state: string },
): Promise<{ url: string; validUntil: string }> {
  const banks = await listEnableBankingBanks(ctx, input.country);
  const bank = banks.find((b) => b.name === input.bank);
  if (!bank)
    throw new LinkInputError(
      'Enable Banking does not list that bank for this country. Pick it from the list again.',
    );
  const days = Math.max(1, Math.min(bank.maxConsentDays ?? DEFAULT_CONSENT_DAYS, MAX_CONSENT_DAYS));
  const validUntil = new Date(ctx.now().getTime() + days * 86_400_000).toISOString();
  const http = await enableBankingClient(ctx, { linking: true });
  const resp = await http.post<{ url?: string }>('/auth', {
    access: { valid_until: validUntil },
    aspsp: { name: bank.name, country: bank.country },
    state: input.state,
    redirect_url: input.redirectUrl,
    psu_type: 'personal',
  });
  if (!resp?.url || !/^https:\/\//.test(resp.url))
    throw new ProviderDataError('Enable Banking', 'authorization');
  return { url: resp.url, validUntil };
}

/** Turns the code from the bank's redirect into a session. */
export async function finishEnableBankingAuth(
  ctx: ConnectorContext,
  code: string,
): Promise<{ sessionId: string; bankName: string | null; accounts: number }> {
  const http = await enableBankingClient(ctx, { linking: true });
  const resp = await http.post<{
    session_id?: string;
    accounts?: unknown[];
    aspsp?: { name?: string };
  }>('/sessions', { code });
  if (!resp?.session_id) throw new ProviderDataError('Enable Banking', 'session');
  return {
    sessionId: resp.session_id,
    bankName: resp.aspsp?.name ?? null,
    accounts: Array.isArray(resp.accounts) ? resp.accounts.length : 0,
  };
}
