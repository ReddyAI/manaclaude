import { AuthorizationError } from '@cloudflare/workers-oauth-provider';
import { noteStatement } from '../changes/record';
import type { Env } from '../env';
import { checkCode, isTwoStepOn } from '../services/two-step';
import { ApiError } from '../util/errors';
import { safeEqual } from '../util/ids';

const FAIL_LIMIT = 10;
const FAIL_WINDOW_SECONDS = 3600;

function escape(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

function page(opts: {
  handle: string;
  clientName: string;
  redirectHost: string;
  scopes: string[];
  /** Two-step sign-in is on. */
  asksCode: boolean;
  error?: string;
}): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to Passbook</title>
<style>
:root{color-scheme:light dark;--bg:#f5f5f7;--card:#fff;--text:#17171a;--muted:#62626a;--accent:#1659d6;--danger:#b42318;--line:#dcdce0}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0d;--card:#18181b;--text:#f2f2f3;--muted:#a8a8ad;--accent:#5e9eff;--danger:#ff8a80;--line:#2f2f34}}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
main{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px;max-width:420px;width:100%}
h1{font-size:20px;margin:0 0 8px}p{margin:0 0 16px;color:var(--muted)}label{display:block;font-weight:600;margin-bottom:6px}
input:not([type=hidden]){width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--text);font-size:16px}
.next{margin-top:16px}.row{display:flex;gap:8px;margin-top:16px}button{flex:1;padding:10px;border-radius:8px;border:1px solid var(--line);font-size:16px;cursor:pointer;background:transparent;color:var(--text)}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}.error{color:var(--danger);margin-bottom:12px}
</style></head><body><main>
<h1>Connect ${escape(opts.clientName)} to Passbook</h1>
<p>${escape(opts.clientName)} wants to read your accounts, transactions, budgets, investments and receipts. It will send you back to <strong>${escape(opts.redirectHost)}</strong>.${
    opts.scopes.includes('write')
      ? " Write tools stay off unless you turn them on in Passbook's settings."
      : ''
  }</p>
${opts.error ? `<p class="error">${escape(opts.error)}</p>` : ''}
<form method="post">
<input type="hidden" name="handle" value="${escape(opts.handle)}">
<label for="password">Owner password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
${
  opts.asksCode
    ? `<label for="code" class="next">Code from your authenticator app, or a backup code</label>
<input id="code" name="code" type="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required>
`
    : ''
}<div class="row"><button type="submit" name="action" value="deny" formnovalidate>Cancel</button><button class="primary" type="submit" name="action" value="approve">Allow</button></div>
</form></main></body></html>`;
}

function html(body: string, headers: Headers, status = 200): Response {
  const h = new Headers(headers);
  h.set('content-type', 'text/html; charset=utf-8');
  h.set('cache-control', 'no-store');
  return new Response(body, { status, headers: h });
}

const SUPPORTED_SCOPES = ['read', 'write'];

/**
 * The OAuth consent page for the MCP server. There is one user, so "signing
 * in" is the owner password (MCP_OWNER_PASSWORD secret), and with two-step
 * sign-in on a code as well. Wrong passwords are counted per IP in KV and blocked
 * after 10 an hour; wrong codes are counted in the database (services/two-step.ts),
 * and only after the right password.
 */
export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  try {
    return await consentResponse(request, env);
  } catch (error) {
    // A rejected client or callback must never receive an error redirect.
    if (
      error instanceof AuthorizationError &&
      error.code !== 'server_error' &&
      error.code !== 'temporarily_unavailable'
    )
      return new Response('Invalid authorization request. Check the registered app and callback.', {
        status: 400,
        headers: { 'cache-control': 'no-store' },
      });
    return new Response('Cannot confirm authorization right now. Try again later.', {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    });
  }
}

async function consentResponse(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  if (!oauth || !env.OAUTH_KV) return new Response('OAuth is not configured.', { status: 500 });
  if (!env.MCP_OWNER_PASSWORD)
    return new Response('Set the MCP_OWNER_PASSWORD secret first.', { status: 503 });
  const authReq = await oauth.parseAuthRequest(request);
  const consent = await oauth.describeConsent(authReq);
  const scopes = authReq.scope.filter((s) => SUPPORTED_SCOPES.includes(s));
  if (authReq.scope.length && !scopes.length)
    throw new AuthorizationError('invalid_scope', { description: 'Unsupported scope' });
  const granted = scopes.length > 0 ? scopes : SUPPORTED_SCOPES;
  const asksCode = await isTwoStepOn(env.DB);
  if (request.method === 'GET') {
    const { handle, headers } = await oauth.beginConsent(authReq);
    return html(
      page({
        handle,
        clientName: consent.clientName,
        redirectHost: consent.redirectHost,
        scopes: granted,
        asksCode,
      }),
      headers,
    );
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const form = await request.formData();
  const handle = String(form.get('handle') ?? '');
  if (form.get('action') === 'deny') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const failKey = `authfail:${ip}`;
  const fails = Number((await env.OAUTH_KV.get(failKey)) ?? '0');
  if (fails >= FAIL_LIMIT)
    return new Response('Too many wrong passwords. Try again in an hour.', { status: 429 });
  // The handle is still valid (not consumed), so the same form can be retried.
  const again = (error: string, status = 401) =>
    html(
      page({
        handle,
        clientName: consent.clientName,
        redirectHost: consent.redirectHost,
        scopes: granted,
        asksCode,
        error,
      }),
      new Headers(),
      status,
    );
  if (!safeEqual(String(form.get('password') ?? ''), env.MCP_OWNER_PASSWORD)) {
    await env.OAUTH_KV.put(failKey, String(fails + 1), { expirationTtl: FAIL_WINDOW_SECONDS });
    return again('Wrong password.');
  }
  if (asksCode) {
    try {
      await checkCode(env, String(form.get('code') ?? ''), new Date(), consent.clientName);
    } catch (e) {
      if (e instanceof ApiError) return again(e.message, e.status === 429 ? 429 : 401);
      throw e;
    }
  }
  const approved = await oauth.approveConsent(request, handle, { scope: granted });
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: 'owner',
    metadata: { label: consent.clientName },
    scope: granted,
    props: { userId: 'owner', scopes: granted, client: consent.clientName },
  });
  await noteStatement(env.DB, { what: 'added', kind: 'key', title: consent.clientName }).run();
  const headers = new Headers(approved.headers);
  headers.set('location', redirectTo);
  return new Response(null, { status: 302, headers });
}
