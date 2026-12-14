import type { ConnectorContext } from '@manaclaude/shared';
import {
  ConnectorRateLimitedError,
  LinkInputError,
  ProviderDataError,
  ProviderHttpError,
} from '../errors';

/**
 * Trade Republic web login, EXPERIMENTAL like the adapter: Trade Republic has
 * no public API, and this follows its web app (as Sure's
 * trade_republic_client.rb and pytr do).
 *
 * 1. POST /api/v1/auth/web/login with the phone number and the 4-digit PIN.
 *    Trade Republic answers with a processId and sends a 4-digit code to the
 *    app (or by text message).
 * 2. POST /api/v1/auth/web/login/{processId}/{code}. The answer sets the
 *    tr_session cookie, which is all the adapter needs (TRADEREPUBLIC_SESSION).
 *
 * The PIN is sent to Trade Republic in step 1 and nowhere else: these helpers
 * never return, store or log it. Error messages never quote what was typed.
 */

export const TRADE_REPUBLIC_API = 'https://api.traderepublic.com';
const PROVIDER = 'Trade Republic';
const HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

export const TRADE_REPUBLIC_PHONE = /^\+[1-9]\d{7,14}$/;
export const TRADE_REPUBLIC_PIN = /^\d{4}$/;
export const TRADE_REPUBLIC_CODE = /^[A-Za-z0-9]{4,8}$/;

async function readError(res: { status: number; text(): Promise<string> }): Promise<{
  code: string;
  wait: number | null;
}> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text) as {
      errors?: { errorCode?: string; meta?: { nextAttemptInSeconds?: number } }[];
    };
    const first = body.errors?.[0];
    const wait = Number(first?.meta?.nextAttemptInSeconds);
    return { code: first?.errorCode ?? '', wait: Number.isFinite(wait) ? wait : null };
  } catch {
    return { code: '', wait: null };
  }
}

/** Step 1: sends the phone number and PIN. Returns the process id and how long the code lasts. */
export async function startTradeRepublicLogin(
  ctx: ConnectorContext,
  input: { phoneNumber: string; pin: string },
): Promise<{ processId: string; countdownSeconds: number | null; channel: 'app' | 'sms' | null }> {
  if (!TRADE_REPUBLIC_PHONE.test(input.phoneNumber))
    throw new LinkInputError(
      'Enter the phone number with its country code, like +49 followed by the number.',
    );
  if (!TRADE_REPUBLIC_PIN.test(input.pin))
    throw new LinkInputError('The Trade Republic PIN is 4 digits.');
  let res: Awaited<ReturnType<ConnectorContext['fetch']>>;
  try {
    res = await ctx.fetch(`${TRADE_REPUBLIC_API}/api/v1/auth/web/login`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ phoneNumber: input.phoneNumber, pin: input.pin }),
    });
  } catch {
    throw new ProviderHttpError(PROVIDER, 0);
  }
  if (!res.ok) {
    const err = await readError(res);
    if (res.status === 429 || /TOO_MANY/i.test(err.code))
      throw new ConnectorRateLimitedError(PROVIDER, err.wait);
    if (res.status === 400 || res.status === 401 || res.status === 403)
      throw new LinkInputError(
        'Trade Republic did not accept that phone number and PIN. Check both and try again.',
      );
    throw new ProviderHttpError(PROVIDER, res.status);
  }
  const body = (await res.json().catch(() => null)) as {
    processId?: string;
    countdownInSeconds?: number;
    '2fa'?: string;
  } | null;
  if (!body?.processId || !/^[A-Za-z0-9-]{8,100}$/.test(body.processId))
    throw new ProviderDataError(PROVIDER, 'login');
  const twoFa = (body['2fa'] ?? '').toUpperCase();
  return {
    processId: body.processId,
    countdownSeconds: typeof body.countdownInSeconds === 'number' ? body.countdownInSeconds : null,
    channel: twoFa === 'SMS' ? 'sms' : twoFa === 'APP' ? 'app' : null,
  };
}

/** The tr_session cookie from a Set-Cookie header (several cookies may share one header). */
export function tradeRepublicSessionCookie(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const m = /(?:^|[\s,;])tr_session=([^;,\s]+)/.exec(setCookie);
  return m?.[1] ? `tr_session=${m[1]}` : null;
}

/** Step 2: sends the code. Returns the cookie the adapter stores as TRADEREPUBLIC_SESSION. */
export async function finishTradeRepublicLogin(
  ctx: ConnectorContext,
  processId: string,
  code: string,
): Promise<{ session: string }> {
  if (!TRADE_REPUBLIC_CODE.test(code))
    throw new LinkInputError('Enter the 4-digit code Trade Republic sent you.');
  let res: Awaited<ReturnType<ConnectorContext['fetch']>>;
  try {
    res = await ctx.fetch(
      `${TRADE_REPUBLIC_API}/api/v1/auth/web/login/${encodeURIComponent(processId)}/${encodeURIComponent(code)}`,
      { method: 'POST', headers: HEADERS, body: '' },
    );
  } catch {
    throw new ProviderHttpError(PROVIDER, 0);
  }
  if (!res.ok) {
    const err = await readError(res);
    if (res.status === 429 || /TOO_MANY/i.test(err.code))
      throw new ConnectorRateLimitedError(PROVIDER, err.wait);
    if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404)
      throw new LinkInputError(
        'Trade Republic did not accept that code. Check it, or start again for a new one.',
      );
    throw new ProviderHttpError(PROVIDER, res.status);
  }
  const session = tradeRepublicSessionCookie(res.headers.get('set-cookie'));
  if (!session) throw new ProviderDataError(PROVIDER, 'no session cookie');
  return { session };
}
