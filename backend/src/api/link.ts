import { actionKey, reserveAction } from '../services/external-actions';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  answerSophtronJob,
  claimSimplefinSetupToken,
  createPlaidLinkToken,
  createSophtronLogin,
  exchangeKiteRequestToken,
  exchangePlaidPublicToken,
  finishEnableBankingAuth,
  finishTradeRepublicLogin,
  getConnector,
  kiteLoginUrl,
  LinkInputError,
  listEnableBankingBanks,
  realieExternalId,
  registerSnaptradeUser,
  rentcastExternalId,
  searchSophtronInstitutions,
  snaptradePortalUrl,
  startEnableBankingAuth,
  startSophtronRefresh,
  startTradeRepublicLogin,
  type SnaptradeUser,
} from '@manaclaude/connectors';
import type {
  BrowserLinkResponse,
  EnableBankingBanksResponse,
  EnableBankingLinkStatus,
  LinkDoneResponse,
  PlaidLinkTokenResponse,
  SophtronLinkStatus,
  TradeRepublicStartResponse,
} from '@manaclaude/shared';
import type { Env } from '../env';
import type { AppDeps } from './app';
import {
  ANDROID_PACKAGE,
  OWNER_CLIENT_ID,
  assertCanLink,
  checkKeys,
  finishLink,
  isConfigured,
  linkContext,
  linkOptions,
  loadConnectionFor,
  markRepaired,
  missingSecretsText,
  plaidEnabled,
  PROPERTY_ORDER,
  requireConfigured,
  requireCredentialsSecret,
} from '../link/service';
import {
  completeSession,
  createSession,
  endSession,
  getSession,
  moveSession,
  sessionSecret,
  type LinkSession,
} from '../link/sessions';
import { KEY_CONNECTORS, KEY_LINKS, keyCredentials } from '../link/keys';
import { safeReturnUrl, signState, verifyState, withParams } from '../link/state';
import { loadCredentials, saveCredentials } from '../sync/credentials';
import { selectAll, selectOne } from '../db/table';
import { accountsTable, connectionsTable } from '../db/tables';
import { ApiError, badRequest, conflict, notFound } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { sophtronStatus } from '../link/sophtron';
import {
  completeSnaptradeLogin,
  completeSnaptradeRepair,
  snaptradeRepairCredentials,
} from '../link/snaptrade';

/**
 * Account linking (session E2). Every route under /v1/link needs the bearer
 * token, except the two browser callbacks below: providers send the person's
 * browser back to them with no token, so each one proves the request with a
 * signed, expiring, single-use `state` (link/state.ts) and nothing else.
 *
 *   Zerodha Kite:   https://manaclaude-api.<subdomain>.workers.dev/v1/link/zerodha_kite/callback
 *   SnapTrade:      https://manaclaude-api.<subdomain>.workers.dev/v1/link/snaptrade/callback
 *   Enable Banking: https://manaclaude-api.<subdomain>.workers.dev/v1/link/enable_banking/callback
 *
 * Rules every route follows: credentials go in once and are saved encrypted
 * with saveCredentials; no response and no log line ever contains one; a
 * provider error becomes a short message without the provider's body.
 */
export const RESERVED_LINK_CALLBACKS = [
  '/v1/link/zerodha_kite/callback',
  '/v1/link/snaptrade/callback',
  '/v1/link/enable_banking/callback',
] as const;

/** Matches the shape of a callback path (kept for other code); only the reserved ones are public. */
export const LINK_CALLBACK_PATTERN = /^\/v1\/link\/[a-z0-9_]+\/callback$/;

export function isPublicLinkCallback(path: string): boolean {
  return (RESERVED_LINK_CALLBACKS as readonly string[]).includes(path);
}

type AppEnv = { Bindings: Env; Variables: { deps: AppDeps } };
type C = Context<AppEnv>;

/** The SnapTrade user this app registers once, kept with the other saved logins. */
const SNAPTRADE_USER_KEY = 'app_snaptrade_user';
const KITE_MINUTES = 10;
/** Trade Republic's code lasts a few minutes; the attempt a little longer. */
const TRADE_REPUBLIC_MINUTES = 10;
const SESSION_MINUTES = 30;

const id = z
  .string()
  .regex(/^[a-z]+_[A-Za-z0-9]+$/)
  .max(80);
const optionalConnection = { connectionId: id.optional() };

/** Address shapes per chain: enough to catch a paste of the wrong thing. */
const ONCHAIN_ADDRESS = {
  bitcoin: /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/,
  evm: /^0x[0-9a-fA-F]{40}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  polkadot: /^[1-9A-HJ-NP-Za-km-z]{46,48}$/,
  cosmos: /^cosmos1[02-9ac-hj-np-z]{38}$/,
} as const;
const ONCHAIN_LABEL = {
  bitcoin: 'Bitcoin',
  evm: 'Ethereum',
  solana: 'Solana',
  polkadot: 'Polkadot',
  cosmos: 'Cosmos',
} as const;

async function parse<T extends z.ZodTypeAny>(c: C, schema: T): Promise<z.infer<T>> {
  let json: unknown = {};
  try {
    const text = await c.req.text();
    json = text.trim() === '' ? {} : JSON.parse(text);
  } catch {
    throw badRequest('Send a JSON body.');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Only the field name and the rule; never the value that was sent.
    throw badRequest(
      issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid body.',
      'invalid_body',
    );
  }
  return parsed.data;
}

const fetchOf = (c: C) => c.get('deps').fetch;
const nowOf = (c: C) => c.get('deps').now?.() ?? new Date();
const contextOf = (c: C, connectorId: string) =>
  linkContext(c.env, connectorId, fetchOf(c), {}, c.get('deps').now);

function publicUrl(env: Env): string {
  const base = env.PUBLIC_URL?.replace(/\/$/, '');
  if (!base || !/^https?:\/\//.test(base))
    throw new ApiError(503, 'not_configured', 'PUBLIC_URL is not set; run the deploy again.');
  return base;
}

/** A small page for the browser after a callback, when there is no app to return to. */
function page(c: C, status: 200 | 400, title: string, text: string): Response {
  const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Billionaire</title></head><body style="margin:0;padding:32px 20px;font-family:system-ui,sans-serif;background:#000814;color:#e6edf7"><h1 style="font-size:22px;margin:0 0 12px">${esc(title)}</h1><p style="font-size:16px;line-height:1.5;margin:0;color:#a9b4c7">${esc(text)}</p></body></html>`,
    status,
    { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  );
}

function backToApp(
  c: C,
  session: Pick<LinkSession, 'returnUrl'> | null,
  connector: string,
  ok: boolean,
  title: string,
  text: string,
): Response {
  const target = session?.returnUrl ? safeReturnUrl(c.env, session.returnUrl) : null;
  if (target) {
    return c.redirect(
      withParams(target, { link: connector, status: ok ? 'ok' : 'error', message: text }),
      302,
    );
  }
  return page(c, ok ? 200 : 400, title, text);
}

// ---------------------------------------------------------------------------
// Sophtron
// ---------------------------------------------------------------------------

const answerSchema = z.intersection(
  z.object({ idempotencyKey: actionKey }),
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('security_answer'),
      answers: z.array(z.string().trim().min(1).max(256)).min(1).max(10),
    }),
    z.object({ type: z.literal('token_choice'), choice: z.string().min(1).max(200) }),
    z.object({ type: z.literal('token_input'), code: z.string().trim().min(1).max(64) }),
    z.object({ type: z.literal('verify_phone') }),
    z.object({ type: z.literal('captcha'), text: z.string().trim().min(1).max(64) }),
  ]),
);

// ---------------------------------------------------------------------------
// SnapTrade
// ---------------------------------------------------------------------------

async function snaptradeUser(c: C): Promise<SnaptradeUser> {
  const saved = await loadCredentials(c.env, SNAPTRADE_USER_KEY);
  if (saved.SNAPTRADE_USER_ID && saved.SNAPTRADE_USER_SECRET) {
    return { userId: saved.SNAPTRADE_USER_ID, userSecret: saved.SNAPTRADE_USER_SECRET };
  }
  // A random id: SnapTrade only needs it to be unique for this app.
  const user = await registerSnaptradeUser(contextOf(c, 'snaptrade'), newId('billionaire'));
  await saveCredentials(
    c.env,
    SNAPTRADE_USER_KEY,
    { SNAPTRADE_USER_ID: user.userId, SNAPTRADE_USER_SECRET: user.userSecret },
    { replace: true },
  );
  return user;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerLinkRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;

  app.get('/v1/link/options', async (c) => c.json(await linkOptions(c.env)));

  // ---- Sophtron: search, sign in, poll the job, answer the bank -------------
  app.post('/v1/link/sophtron/institutions', async (c) => {
    requireConfigured(c.env, 'sophtron');
    const b = await parse(c, z.object({ query: z.string().trim().min(2).max(100) }));
    const institutions = await searchSophtronInstitutions(contextOf(c, 'sophtron'), b.query);
    return c.json({ institutions });
  });

  app.post('/v1/link/sophtron/start', async (c) => {
    requireConfigured(c.env, 'sophtron');
    const b = await parse(
      c,
      z.object({
        idempotencyKey: actionKey,
        institutionId: z.string().min(1).max(100).optional(),
        institutionName: z.string().min(1).max(120).optional(),
        username: z.string().min(1).max(200).optional(),
        password: z.string().min(1).max(500).optional(),
        pin: z.string().max(50).optional(),
        refresh: z.boolean().optional(),
        reviewAccounts: z.boolean().optional(),
        ...optionalConnection,
      }),
    );
    if (b.refresh ? !b.connectionId : !b.institutionId || !b.username || !b.password)
      throw badRequest('Choose the bank and enter the required sign-in details.');
    const claim = await reserveAction(
      c.env.DB,
      'sophtron_start',
      b.idempotencyKey,
      [b.institutionId, b.connectionId, !!b.refresh, !!b.reviewAccounts, b.institutionName],
      nowOf(c),
    );
    if (claim?.replay !== undefined) {
      const existing = await getSession(c.env, claim.replay, 'sophtron', nowOf(c));
      if (!existing) throw notFound('This sign-in has expired. Start again.');
      // A failed first poll must not hide an already saved link ID. Let
      // the normal status endpoint resume polling the existing job.
      if (existing.status === 'pending' || existing.status === 'finalizing')
        return c.json({ linkId: existing.id, status: 'pending' } satisfies SophtronLinkStatus);
      return c.json(
        await sophtronStatus(c.env, existing, contextOf(c, 'sophtron'), () => nowOf(c)),
      );
    }
    const ctx = contextOf(c, 'sophtron');
    let secret: Record<string, string>;
    let status: 'pending' | 'finalizing' = 'pending';
    let institutionName = b.institutionName ?? null;
    if (b.refresh) {
      if (!b.connectionId) throw badRequest('Say which connection to repair.');
      const conn = await loadConnectionFor(c.env.DB, b.connectionId, 'sophtron');
      institutionName = conn.institutionName;
      const creds = await loadCredentials(c.env, conn.id);
      if (!creds.SOPHTRON_USER_INSTITUTION_ID)
        throw conflict('This connection has no saved Sophtron login. Sign in again instead.');
      const job = await startSophtronRefresh(ctx, creds.SOPHTRON_USER_INSTITUTION_ID);
      status = job ? 'pending' : 'finalizing';
      secret = job ? { jobId: job.jobId } : {};
    } else {
      if (!b.institutionId || !b.username || !b.password)
        throw badRequest('Choose the bank and enter its user name and password.');
      if (b.connectionId) {
        const conn = await loadConnectionFor(c.env.DB, b.connectionId, 'sophtron');
        institutionName = institutionName ?? conn.institutionName;
      } else {
        await assertCanLink(c.env.DB, 'sophtron');
      }
      // The bank password goes to Sophtron here and nowhere else: it is not stored or logged.
      const login = await createSophtronLogin(ctx, {
        institutionId: b.institutionId,
        username: b.username,
        password: b.password,
        pin: b.pin,
      });
      secret = { jobId: login.jobId, userInstitutionId: login.userInstitutionId };
    }
    const session = await createSession(c.env, {
      now: nowOf(c),
      connectorId: 'sophtron',
      onSave: claim?.complete,
      status,
      connectionId: b.connectionId ?? null,
      institutionName,
      minutes: SESSION_MINUTES,
      reviewAccounts: b.reviewAccounts,
      secret,
    });
    return c.json(await sophtronStatus(c.env, session, contextOf(c, 'sophtron'), () => nowOf(c)));
  });

  app.get('/v1/link/sophtron/:linkId', async (c) => {
    requireConfigured(c.env, 'sophtron');
    const session = await getSession(c.env, c.req.param('linkId'), 'sophtron', nowOf(c));
    if (!session) throw notFound('This sign-in has expired. Start again.');
    return c.json(await sophtronStatus(c.env, session, contextOf(c, 'sophtron'), () => nowOf(c)));
  });

  app.post('/v1/link/sophtron/:linkId/answer', async (c) => {
    requireConfigured(c.env, 'sophtron');
    const session = await getSession(c.env, c.req.param('linkId'), 'sophtron', nowOf(c));
    if (!session) throw notFound('This sign-in has expired. Start again.');
    const answer = await parse(c, answerSchema);
    const claim = await reserveAction(
      c.env.DB,
      'sophtron_answer',
      answer.idempotencyKey,
      [session.id, answer.type],
      nowOf(c),
    );
    if (claim?.replay !== undefined)
      return c.json({ linkId: session.id, status: 'pending' } satisfies SophtronLinkStatus);
    if (session.status !== 'pending') throw notFound('This sign-in has ended. Check its status.');
    const secret = await sessionSecret(c.env, session.id);
    if (!secret.jobId) throw notFound('This sign-in has expired. Start again.');
    await answerSophtronJob(contextOf(c, 'sophtron'), secret.jobId, answer);
    await claim?.complete(session.id).run();
    return c.json({ linkId: session.id, status: 'pending' } satisfies SophtronLinkStatus);
  });

  // ---- SimpleFIN: claim the setup token for the access URL ------------------
  app.post('/v1/link/simplefin', async (c) => {
    requireCredentialsSecret(c.env);
    const b = await parse(
      c,
      z.object({
        setupToken: z.string().trim().min(20).max(2000),
        reviewAccounts: z.boolean().optional(),
        ...optionalConnection,
      }),
    );
    if (b.connectionId) await loadConnectionFor(c.env.DB, b.connectionId, 'simplefin');
    else await assertCanLink(c.env.DB, 'simplefin');
    const accessUrl = await claimSimplefinSetupToken(contextOf(c, 'simplefin'), b.setupToken);
    const done = await finishLink(c.env, {
      now: nowOf(c),
      connectorId: 'simplefin',
      institutionName: 'SimpleFIN',
      credentials: { SIMPLEFIN_ACCESS_URL: accessUrl },
      reviewAccounts: b.reviewAccounts,
      connectionId: b.connectionId,
    });
    return c.json(
      { connectionIds: [done.connectionId], repaired: done.repaired } satisfies LinkDoneResponse,
      201,
    );
  });

  // ---- SnapTrade: register the user, open the portal, record the authorization
  app.post('/v1/link/snaptrade/start', async (c) => {
    requireConfigured(c.env, 'snaptrade');
    const b = await parse(
      c,
      z.object({ returnUrl: z.string().max(500).optional(), ...optionalConnection }),
    );
    let reconnect: string | undefined;
    let repairCredentials: Record<string, string> | undefined;
    if (b.connectionId) {
      const conn = await loadConnectionFor(c.env.DB, b.connectionId, 'snaptrade');
      repairCredentials = await snaptradeRepairCredentials(c.env, conn.id);
      reconnect = repairCredentials.SNAPTRADE_AUTHORIZATION_ID;
    } else {
      await assertCanLink(c.env.DB, 'snaptrade');
    }
    const user = repairCredentials
      ? {
          userId: repairCredentials.SNAPTRADE_USER_ID!,
          userSecret: repairCredentials.SNAPTRADE_USER_SECRET!,
        }
      : await snaptradeUser(c);
    const session = await createSession(c.env, {
      now: nowOf(c),
      connectorId: 'snaptrade',
      secret: repairCredentials,
      connectionId: b.connectionId ?? null,
      returnUrl: safeReturnUrl(c.env, b.returnUrl),
      minutes: SESSION_MINUTES,
    });
    const state = await signState(c.env, session.id, new Date(session.expiresAt));
    const callback = withParams(`${publicUrl(c.env)}/v1/link/snaptrade/callback`, { state });
    const url = await snaptradePortalUrl(contextOf(c, 'snaptrade'), user, {
      customRedirect: callback,
      reconnect,
    });
    return c.json({ linkId: session.id, url } satisfies BrowserLinkResponse);
  });

  app.get('/v1/link/snaptrade/callback', async (c) => {
    const linkId = await verifyState(c.env, c.req.query('state'), nowOf(c));
    const session = linkId ? await getSession(c.env, linkId, 'snaptrade', nowOf(c)) : null;
    if (!session) {
      return page(c, 400, 'This link has expired', 'Go back to Billionaire and start again.');
    }
    await moveSession(c.env, session.id, ['pending'], 'returned', nowOf(c));
    return backToApp(
      c,
      session,
      'snaptrade',
      true,
      'Brokerage connected',
      'Go back to Billionaire and tap Done to finish.',
    );
  });

  app.get('/v1/link/snaptrade/:linkId', async (c) => {
    const session = await getSession(c.env, c.req.param('linkId'), 'snaptrade', nowOf(c));
    if (!session) throw notFound('This link has expired. Start again.');
    // Older Workers could mark a session done without recording all of its connections.
    const status =
      session.status === 'done' && !session.completion ? 'result_unavailable' : session.status;
    return c.json({ linkId: session.id, status, completion: session.completion });
  });

  app.post('/v1/link/snaptrade/:linkId/complete', async (c) => {
    const session = await getSession(c.env, c.req.param('linkId'), 'snaptrade', nowOf(c));
    if (!session || session.status === 'failed')
      throw notFound('This link has expired. Start again.');
    if (session.status === 'done') {
      if (session.completion) return c.json(session.completion);
      throw conflict(
        'This older sign-in has no saved result. Reload Accounts before starting again.',
        'link_result_unavailable',
      );
    }
    requireConfigured(c.env, 'snaptrade');
    const ctx = contextOf(c, 'snaptrade');
    const now = () => nowOf(c);
    try {
      if (session.connectionId)
        return c.json(await completeSnaptradeRepair(c.env, session, ctx, now));
      const result = await completeSnaptradeLogin(c.env, session, ctx, await snaptradeUser(c), now);
      return c.json(result, 201);
    } catch (error) {
      // A concurrent completion may already have committed, even after a provider error or lost reply.
      const current = await getSession(c.env, session.id, 'snaptrade', now());
      if (current?.status === 'done' && current.completion) return c.json(current.completion);
      throw error;
    }
  });

  // ---- Zerodha Kite: login redirect with a signed state, daily re-login ---------
  app.post('/v1/link/zerodha_kite/start', async (c) => {
    requireConfigured(c.env, 'zerodha_kite');
    const b = await parse(
      c,
      z.object({ returnUrl: z.string().max(500).optional(), ...optionalConnection }),
    );
    // Kite allows one login per person, so an existing Zerodha connection is re-logged in, never doubled.
    let connectionId = b.connectionId ?? null;
    if (connectionId) await loadConnectionFor(c.env.DB, connectionId, 'zerodha_kite');
    else {
      const existing = await selectAll(c.env.DB, connectionsTable, "connector_id = 'zerodha_kite'");
      connectionId = existing[0]?.id ?? null;
      if (!connectionId) await assertCanLink(c.env.DB, 'zerodha_kite');
    }
    const session = await createSession(c.env, {
      now: nowOf(c),
      connectorId: 'zerodha_kite',
      connectionId,
      institutionName: 'Zerodha',
      returnUrl: safeReturnUrl(c.env, b.returnUrl),
      minutes: KITE_MINUTES,
    });
    const state = await signState(c.env, session.id, new Date(session.expiresAt));
    const apiKey = contextOf(c, 'zerodha_kite').secrets.KITE_API_KEY ?? '';
    return c.json({
      linkId: session.id,
      url: kiteLoginUrl(apiKey, state),
    } satisfies BrowserLinkResponse);
  });

  app.get('/v1/link/zerodha_kite/callback', async (c) => {
    const now = nowOf(c);
    const linkId = await verifyState(c.env, c.req.query('state'), now);
    const session = linkId ? await getSession(c.env, linkId, 'zerodha_kite', now) : null;
    if (!session) {
      return page(
        c,
        400,
        'This login link has expired',
        'Go back to Billionaire and tap Reconnect again.',
      );
    }
    const requestToken = c.req.query('request_token');
    if (c.req.query('status') !== 'success' || !requestToken || requestToken.length > 200) {
      await endSession(c.env, session.id, 'failed', now);
      return backToApp(
        c,
        session,
        'zerodha_kite',
        false,
        'Zerodha login was cancelled',
        'Nothing changed. Try again from Billionaire.',
      );
    }
    // Single use: a replayed callback finds the session already taken.
    if (!(await moveSession(c.env, session.id, ['pending'], 'returned', now))) {
      return page(c, 400, 'This login link was already used', 'Go back to Billionaire.');
    }
    try {
      requireConfigured(c.env, 'zerodha_kite');
      const accessToken = await exchangeKiteRequestToken(
        contextOf(c, 'zerodha_kite'),
        requestToken,
      );
      await finishLink(c.env, {
        now: nowOf(c),
        connectorId: 'zerodha_kite',
        institutionName: 'Zerodha',
        credentials: { KITE_ACCESS_TOKEN: accessToken },
        connectionId: session.connectionId,
      });
      await endSession(c.env, session.id, 'done', now);
      return backToApp(
        c,
        session,
        'zerodha_kite',
        true,
        'Zerodha is connected',
        'Go back to Billionaire. It syncs in a moment.',
      );
    } catch (e) {
      await endSession(c.env, session.id, 'failed', now);
      const message =
        e instanceof ApiError
          ? e.message
          : 'Zerodha did not finish the login. Try again from Billionaire.';
      console.error('Zerodha login failed', e instanceof Error ? e.name : 'error');
      return backToApp(c, session, 'zerodha_kite', false, 'Zerodha login failed', message);
    }
  });

  // ---- Plaid: link token, Plaid Link, public token exchange (off until enabled) ---
  const requirePlaid = (c: C) => {
    if (!plaidEnabled(c.env))
      throw conflict('Plaid is off until you say so. Nothing was sent to Plaid.', 'plaid_off');
    requireConfigured(c.env, 'plaid');
  };

  app.post('/v1/link/plaid/link-token', async (c) => {
    requirePlaid(c);
    const b = await parse(
      c,
      z.object({ platform: z.enum(['android', 'ios', 'web']), ...optionalConnection }),
    );
    let accessToken: string | undefined;
    if (b.connectionId) {
      await loadConnectionFor(c.env.DB, b.connectionId, 'plaid');
      accessToken = (await loadCredentials(c.env, b.connectionId)).PLAID_ACCESS_TOKEN;
      if (!accessToken) throw conflict('This connection has no saved Plaid login.');
    } else {
      await assertCanLink(c.env.DB, 'plaid');
    }
    const token = await createPlaidLinkToken(contextOf(c, 'plaid'), {
      clientUserId: OWNER_CLIENT_ID,
      platform: b.platform,
      androidPackageName: ANDROID_PACKAGE,
      redirectUri: c.env.PLAID_REDIRECT_URI,
      accessToken,
    });
    return c.json(token satisfies PlaidLinkTokenResponse);
  });

  app.post('/v1/link/plaid/exchange', async (c) => {
    requirePlaid(c);
    const b = await parse(
      c,
      z.object({
        publicToken: z.string().min(10).max(500).optional(),
        institutionName: z.string().min(1).max(120).optional(),
        ...optionalConnection,
      }),
    );
    if (!b.publicToken) {
      if (!b.connectionId) throw badRequest('Send the public token from Plaid Link.');
      const done = await markRepaired(c.env, b.connectionId, 'plaid', nowOf(c));
      return c.json({
        connectionIds: [done.connectionId],
        repaired: true,
      } satisfies LinkDoneResponse);
    }
    if (!b.connectionId) await assertCanLink(c.env.DB, 'plaid');
    const exchanged = await exchangePlaidPublicToken(contextOf(c, 'plaid'), b.publicToken);
    const done = await finishLink(c.env, {
      now: nowOf(c),
      connectorId: 'plaid',
      institutionName: b.institutionName ?? 'Bank (Plaid)',
      credentials: { PLAID_ACCESS_TOKEN: exchanged.accessToken, PLAID_ITEM_ID: exchanged.itemId },
      connectionId: b.connectionId,
    });
    return c.json(
      { connectionIds: [done.connectionId], repaired: done.repaired } satisfies LinkDoneResponse,
      201,
    );
  });

  // ---- Coinbase and WazirX: read-only API keys ---------------------------------
  // ---- On-chain wallets: a public address, no key ------------------------------
  // One connection per address. Nothing is checked online here: the first
  // sync reads the address and says what the chain's public service answered.
  app.post('/v1/link/onchain', async (c) => {
    requireCredentialsSecret(c.env);
    const b = await parse(
      c,
      z.object({
        chain: z.enum(['bitcoin', 'evm', 'solana', 'polkadot', 'cosmos']),
        address: z.string().trim().min(10).max(120),
        name: z.string().trim().max(60).optional(),
        ...optionalConnection,
      }),
    );
    if (!ONCHAIN_ADDRESS[b.chain].test(b.address))
      throw badRequest(
        `This does not look like a ${ONCHAIN_LABEL[b.chain]} address. Copy it again from your wallet.`,
        'link_input',
      );
    if (b.connectionId) await loadConnectionFor(c.env.DB, b.connectionId, 'onchain');
    else {
      await assertCanLink(c.env.DB, 'onchain');
      // The same address twice would count its coins twice.
      for (const conn of await selectAll(c.env.DB, connectionsTable, "connector_id = 'onchain'")) {
        const saved = await loadCredentials(c.env, conn.id);
        if (saved.ONCHAIN_CHAIN === b.chain && saved.ONCHAIN_ADDRESS === b.address)
          throw conflict('This address is already linked.', 'already_linked');
      }
    }
    const done = await finishLink(c.env, {
      now: nowOf(c),
      connectorId: 'onchain',
      institutionName: b.name || `${ONCHAIN_LABEL[b.chain]} wallet`,
      credentials: {
        ONCHAIN_CHAIN: b.chain,
        ONCHAIN_ADDRESS: b.address,
        ...(b.name ? { ONCHAIN_NAME: b.name } : {}),
      },
      connectionId: b.connectionId,
    });
    return c.json(
      { connectionIds: [done.connectionId], repaired: done.repaired } satisfies LinkDoneResponse,
      201,
    );
  });

  app.post('/v1/link/keys', async (c) => {
    requireCredentialsSecret(c.env);
    const b = await parse(
      c,
      z.object({
        connectorId: z.enum(KEY_CONNECTORS),
        apiKey: z.string().trim().min(8).max(500),
        apiSecret: z.string().trim().max(5000).optional(),
        site: z.enum(['us', 'global']).optional(),
        ...optionalConnection,
      }),
    );
    if (b.connectionId) await loadConnectionFor(c.env.DB, b.connectionId, b.connectorId);
    else await assertCanLink(c.env.DB, b.connectorId);
    const credentials = keyCredentials(b);
    await checkKeys(c.env, b.connectorId, credentials, fetchOf(c), c.get('deps').now);
    const done = await finishLink(c.env, {
      now: nowOf(c),
      connectorId: b.connectorId,
      institutionName:
        b.connectorId === 'binance' && b.site === 'us'
          ? 'Binance.US'
          : KEY_LINKS[b.connectorId].name,
      credentials,
      connectionId: b.connectionId,
    });
    return c.json(
      { connectionIds: [done.connectionId], repaired: done.repaired } satisfies LinkDoneResponse,
      201,
    );
  });

  // ---- Property values (RentCast, Realie): an address, valued on each sync ----
  // Each call counts against the provider's free plan, so sync refreshes a
  // property at most monthly (VALUATION_CONNECTORS in sync/secrets.ts).
  app.post('/v1/link/property', async (c) => {
    requireCredentialsSecret(c.env);
    const b = await parse(
      c,
      z.object({
        provider: z.enum(PROPERTY_ORDER).optional(),
        street: z.string().trim().min(3).max(200),
        city: z.string().trim().max(100).optional(),
        state: z
          .string()
          .trim()
          .regex(/^[A-Za-z]{2}$/, 'Use the two-letter state code.'),
        zip: z
          .string()
          .trim()
          .regex(/^\d{5}(-\d{4})?$/, 'Use a 5-digit ZIP code.')
          .optional(),
        accountId: z
          .string()
          .regex(/^[A-Za-z0-9_-]+$/)
          .max(80)
          .optional(),
        ...optionalConnection,
      }),
    );
    let provider: (typeof PROPERTY_ORDER)[number] | undefined = b.provider;
    if (b.connectionId) {
      const conn = await selectOne(c.env.DB, connectionsTable, 'id = ?', [b.connectionId]);
      const kind = PROPERTY_ORDER.find((p) => p === conn?.connectorId);
      if (!conn || !kind || (provider && provider !== kind))
        throw notFound('Connection not found.');
      provider = kind;
    }
    if (provider && !isConfigured(c.env, provider))
      throw conflict(
        `${getConnector(provider)?.name ?? provider} is not set up yet: ${missingSecretsText(provider)}.`,
        'not_configured',
      );
    provider = provider ?? PROPERTY_ORDER.find((p) => isConfigured(c.env, p));
    if (!provider)
      throw conflict(
        'Property values are not set up yet: add RENTCAST_API_KEY or REALIE_API_KEY as a Worker secret (in backend/, run npx wrangler secret put RENTCAST_API_KEY).',
        'not_configured',
      );
    const state = b.state.toUpperCase();
    const city = b.city || undefined;
    const zip = b.zip || undefined;
    let credentials: Record<string, string>;
    let externalId: string;
    if (provider === 'rentcast') {
      if (!city) throw badRequest('RentCast needs the city as well.', 'link_input');
      const address = [b.street, city, [state, zip].filter(Boolean).join(' ')].join(', ');
      credentials = { RENTCAST_ADDRESS: address };
      externalId = rentcastExternalId(address);
    } else {
      credentials = {
        REALIE_ADDRESS: b.street,
        REALIE_STATE: state,
        ...(city ? { REALIE_CITY: city } : {}),
        ...(zip ? { REALIE_ZIP: zip } : {}),
      };
      externalId = realieExternalId(b.street, state);
    }
    // The same address twice would count the property twice.
    const valuations = await selectAll(
      c.env.DB,
      connectionsTable,
      "connector_id IN ('rentcast', 'realie')",
    );
    for (const conn of valuations) {
      if (conn.id === b.connectionId) continue;
      const saved = await loadCredentials(c.env, conn.id);
      const same =
        conn.connectorId === 'rentcast'
          ? saved.RENTCAST_ADDRESS?.toLowerCase() === credentials.RENTCAST_ADDRESS?.toLowerCase()
          : saved.REALIE_ADDRESS?.toLowerCase() === b.street.toLowerCase() &&
            saved.REALIE_STATE === state;
      if (same) throw conflict('This address is already linked.', 'already_linked');
    }
    // A property kept by hand can take the provider's value instead of a second account.
    if (b.accountId) {
      if (b.connectionId) throw badRequest('Choose an account only for a new link.');
      const account = await selectOne(c.env.DB, accountsTable, 'id = ?', [b.accountId]);
      if (!account) throw notFound('Account not found.');
      if (account.type !== 'property' || account.connectionId !== null)
        throw conflict(
          'Only a property account you keep by hand can take a provider value.',
          'account_not_manual',
        );
      if (account.currency !== 'USD')
        throw conflict('Property values are in US dollars; this account is not.', 'currency');
    } else if (!b.connectionId) {
      await assertCanLink(c.env.DB, provider);
    }
    const done = await finishLink(c.env, {
      now: nowOf(c),
      connectorId: provider,
      institutionName: `${b.street}, ${state}`,
      credentials,
      connectionId: b.connectionId,
    });
    if (b.accountId) {
      const now = nowIso(nowOf(c));
      const bound = await c.env.DB.prepare(
        'UPDATE accounts SET connection_id = ?, external_id = ?, updated_at = ? WHERE id = ? AND connection_id IS NULL',
      )
        .bind(done.connectionId, externalId, now, b.accountId)
        .run();
      if ((bound.meta.changes ?? 0) === 1) {
        await c.env.DB.prepare('UPDATE connections SET account_ids = ? WHERE id = ?')
          .bind(JSON.stringify([b.accountId]), done.connectionId)
          .run();
      }
    }
    return c.json(
      { connectionIds: [done.connectionId], repaired: done.repaired } satisfies LinkDoneResponse,
      201,
    );
  });

  // ---- Enable Banking (EU and UK): pick the bank, approve at the bank, come back ----
  app.get('/v1/link/enable_banking/banks', async (c) => {
    requireConfigured(c.env, 'enable_banking');
    const country = (c.req.query('country') ?? '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) throw badRequest('Choose a country.', 'invalid_body');
    const banks = await listEnableBankingBanks(contextOf(c, 'enable_banking'), country);
    return c.json({ banks } satisfies EnableBankingBanksResponse);
  });

  app.post('/v1/link/enable_banking/start', async (c) => {
    requireConfigured(c.env, 'enable_banking');
    const b = await parse(
      c,
      z.object({
        country: z
          .string()
          .trim()
          .regex(/^[A-Za-z]{2}$/),
        bank: z.string().trim().min(1).max(200),
        returnUrl: z.string().max(500).optional(),
        ...optionalConnection,
      }),
    );
    if (b.connectionId) await loadConnectionFor(c.env.DB, b.connectionId, 'enable_banking');
    else await assertCanLink(c.env.DB, 'enable_banking');
    const session = await createSession(c.env, {
      now: nowOf(c),
      connectorId: 'enable_banking',
      connectionId: b.connectionId ?? null,
      institutionName: b.bank,
      returnUrl: safeReturnUrl(c.env, b.returnUrl),
      minutes: SESSION_MINUTES,
    });
    const state = await signState(c.env, session.id, new Date(session.expiresAt));
    try {
      const auth = await startEnableBankingAuth(contextOf(c, 'enable_banking'), {
        bank: b.bank,
        country: b.country.toUpperCase(),
        redirectUrl: `${publicUrl(c.env)}/v1/link/enable_banking/callback`,
        state,
      });
      return c.json({ linkId: session.id, url: auth.url } satisfies BrowserLinkResponse);
    } catch (e) {
      await endSession(c.env, session.id, 'failed', nowOf(c));
      throw e;
    }
  });

  app.get('/v1/link/enable_banking/callback', async (c) => {
    const now = nowOf(c);
    const linkId = await verifyState(c.env, c.req.query('state'), now);
    const session = linkId ? await getSession(c.env, linkId, 'enable_banking', now) : null;
    if (!session) {
      return page(c, 400, 'This bank link has expired', 'Go back to Billionaire and start again.');
    }
    const code = c.req.query('code');
    if (c.req.query('error') || !code || code.length > 500) {
      await endSession(c.env, session.id, 'failed', now);
      return backToApp(
        c,
        session,
        'enable_banking',
        false,
        'The bank did not give access',
        'Nothing changed. Try again from Billionaire.',
      );
    }
    // Single use: a replayed callback finds the session already taken.
    if (!(await moveSession(c.env, session.id, ['pending'], 'returned', now))) {
      return page(c, 400, 'This bank link was already used', 'Go back to Billionaire.');
    }
    try {
      requireConfigured(c.env, 'enable_banking');
      const auth = await finishEnableBankingAuth(contextOf(c, 'enable_banking'), code);
      const done = await finishLink(c.env, {
        now,
        connectorId: 'enable_banking',
        institutionName: auth.bankName ?? session.institutionName ?? 'Bank',
        credentials: { ENABLEBANKING_SESSION_ID: auth.sessionId },
        connectionId: session.connectionId,
      });
      await completeSession(
        c.env,
        session.id,
        { connectionIds: [done.connectionId], repaired: done.repaired },
        now,
      );
      return backToApp(
        c,
        session,
        'enable_banking',
        true,
        'Your bank is connected',
        'Go back to Billionaire. It syncs in a moment.',
      );
    } catch (e) {
      await endSession(c.env, session.id, 'failed', now);
      const message =
        e instanceof ApiError || e instanceof LinkInputError
          ? e.message
          : 'The bank link did not finish. Try again from Billionaire.';
      console.error('Enable Banking link failed', e instanceof Error ? e.name : 'error');
      return backToApp(c, session, 'enable_banking', false, 'The bank link failed', message);
    }
  });

  app.get('/v1/link/enable_banking/:linkId', async (c) => {
    const session = await getSession(c.env, c.req.param('linkId'), 'enable_banking', nowOf(c));
    if (!session) throw notFound('This bank link has expired. Start again.');
    return c.json({
      linkId: session.id,
      status: session.status === 'finalizing' ? 'returned' : session.status,
      completion: session.completion,
    } satisfies EnableBankingLinkStatus);
  });

  // ---- Trade Republic: phone number and PIN, then the code from the app -------
  // The PIN goes to Trade Republic once, in the start call, and is never
  // stored or logged. Only the process id waits, encrypted, for the code.
  app.post('/v1/link/trade_republic/start', async (c) => {
    requireCredentialsSecret(c.env);
    const b = await parse(
      c,
      z.object({
        idempotencyKey: actionKey,
        phoneNumber: z.string().trim().min(6).max(30),
        pin: z.string().trim().min(1).max(20),
        ...optionalConnection,
      }),
    );
    const phoneNumber = b.phoneNumber.replace(/[\s()-]/g, '').replace(/^00/, '+');
    if (b.connectionId) await loadConnectionFor(c.env.DB, b.connectionId, 'trade_republic');
    else await assertCanLink(c.env.DB, 'trade_republic');
    const claim = await reserveAction(
      c.env.DB,
      'trade_republic_start',
      b.idempotencyKey,
      [b.connectionId ?? null],
      nowOf(c),
    );
    if (claim?.replay !== undefined) {
      const existing = await getSession(c.env, claim.replay, 'trade_republic', nowOf(c));
      if (!existing) throw notFound('This sign-in has expired. Start again.');
      return c.json({
        linkId: existing.id,
        channel: null,
        countdownSeconds: null,
      } satisfies TradeRepublicStartResponse);
    }
    const login = await startTradeRepublicLogin(contextOf(c, 'trade_republic'), {
      phoneNumber,
      pin: b.pin,
    });
    const session = await createSession(c.env, {
      now: nowOf(c),
      connectorId: 'trade_republic',
      connectionId: b.connectionId ?? null,
      institutionName: 'Trade Republic',
      minutes: TRADE_REPUBLIC_MINUTES,
      secret: { processId: login.processId },
      onSave: claim?.complete,
    });
    return c.json({
      linkId: session.id,
      channel: login.channel,
      countdownSeconds: login.countdownSeconds,
    } satisfies TradeRepublicStartResponse);
  });

  app.post('/v1/link/trade_republic/:linkId/code', async (c) => {
    const now = nowOf(c);
    const session = await getSession(c.env, c.req.param('linkId'), 'trade_republic', now);
    if (!session || session.status === 'failed')
      throw notFound('This sign-in has expired. Start again.');
    // A repeat after a lost answer gets the saved result.
    if (session.status === 'done' && session.completion) return c.json(session.completion);
    requireCredentialsSecret(c.env);
    const b = await parse(c, z.object({ code: z.string().trim().min(1).max(20) }));
    if (!(await moveSession(c.env, session.id, ['pending'], 'finalizing', now)))
      throw conflict('This code is already being checked. Wait a moment.', 'action_in_progress');
    const secret = await sessionSecret(c.env, session.id);
    try {
      if (!secret.processId) throw notFound('This sign-in has expired. Start again.');
      const login = await finishTradeRepublicLogin(
        contextOf(c, 'trade_republic'),
        secret.processId,
        b.code,
      );
      const done = await finishLink(c.env, {
        now,
        connectorId: 'trade_republic',
        institutionName: 'Trade Republic',
        credentials: { TRADEREPUBLIC_SESSION: login.session },
        connectionId: session.connectionId,
      });
      const result = { connectionIds: [done.connectionId], repaired: done.repaired };
      await completeSession(c.env, session.id, result, now);
      return c.json(result satisfies LinkDoneResponse, done.repaired ? 200 : 201);
    } catch (e) {
      // A mistyped code can be typed again; anything else ends the attempt.
      if (e instanceof LinkInputError)
        await moveSession(c.env, session.id, ['finalizing'], 'pending', now);
      else await endSession(c.env, session.id, 'failed', now);
      throw e;
    }
  });
}
