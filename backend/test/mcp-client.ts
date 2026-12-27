import { expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { BASE, type client } from './worker';

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

interface SignInExtras {
  code?: string;
  onPage?: (
    html: string,
    submit: (password: string, code?: string) => Promise<Response>,
  ) => Promise<void>;
}

/**
 * Walks the same OAuth flow Claude and Perplexity use: DCR, consent page, PKCE token exchange.
 * `code` is what to type with two-step sign-in on; `onPage` sees the page and can post to it first.
 */
export async function getAccessToken(
  raw: ReturnType<typeof client>['raw'],
  scope = 'read write',
  { code: typed, onPage }: SignInExtras = {},
) {
  const meta = await raw('/.well-known/oauth-authorization-server');
  expect(meta.status).toBe(200);
  const as = (await meta.json()) as {
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint: string;
  };
  const prm = await raw('/.well-known/oauth-protected-resource/mcp');
  expect(prm.status).toBe(200);
  expect(((await prm.json()) as { resource: string }).resource).toBe(`${BASE}/mcp`);

  const reg = await raw(as.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test Assistant',
      redirect_uris: ['https://assistant.example/callback'],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  expect(reg.status).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };

  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  const params = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: 'https://assistant.example/callback',
    scope,
    state: 'xyz',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${BASE}/mcp`,
  });
  const authUrl = `${as.authorization_endpoint}?${params}`;
  const page = await raw(authUrl);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('Connect Test Assistant to Passbook');
  const handle = html.match(/name="handle" value="([^"]+)"/)![1]!;
  const cookie = (page.headers.get('set-cookie') ?? '').split(';')[0]!;

  const submit = (password: string, second?: string) =>
    raw(authUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
      body: new URLSearchParams({
        handle,
        password,
        action: 'approve',
        ...(second === undefined ? {} : { code: second }),
      }).toString(),
      redirect: 'manual',
    });
  await onPage?.(html, submit);
  const wrong = await submit('nope', typed);
  expect(wrong.status).toBe(401);
  const ok = await submit('test-owner-password', typed);
  expect(ok.status).toBe(302);
  const location = new URL(ok.headers.get('location')!);
  expect(location.origin + location.pathname).toBe('https://assistant.example/callback');
  expect(location.searchParams.get('state')).toBe('xyz');
  const code = location.searchParams.get('code')!;

  const tok = await raw(as.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://assistant.example/callback',
      client_id,
      code_verifier: verifier,
      resource: `${BASE}/mcp`,
    }).toString(),
  });
  expect(tok.status).toBe(200);
  return ((await tok.json()) as { access_token: string }).access_token;
}

export async function connect(raw: ReturnType<typeof client>['raw'], token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (url, init) => raw(String(url), init as RequestInit),
  });
  const mcp = new Client({ name: 'test-client', version: '1.0.0' });
  await mcp.connect(transport);
  return mcp;
}

/** What a tool answered. */
export function json(res: unknown): Record<string, unknown> {
  const content = (res as { content: { type: string; text: string }[] }).content;
  return JSON.parse(content[0]!.text) as Record<string, unknown>;
}
