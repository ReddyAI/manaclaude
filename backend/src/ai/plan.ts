import type { AiModel, AiPlan, AiPlanStartResponse } from '@manaclaude/shared';
import { localSampleSeedEnabled, type Env } from '../env';
import { getSettings } from '../services/settings';
import {
  deleteCredentials,
  loadCredentials,
  saveCredentials,
  type Credentials,
} from '../sync/credentials';
import { badRequest } from '../util/errors';
import { newId, nowIso, safeEqual } from '../util/ids';
import { CHATGPT_MODEL, OPENAI_URL, openAiModels, type Service } from './openai';
import { onTheWay, planBusy, planEnded, planNotLinked, planNotRenewed } from './trouble';
import { AiNotAllowedError, type AiDeps } from './types';

/**
 * A ChatGPT plan in place of an API key, through OpenAI's "Sign in with
 * ChatGPT" for open-source and personal apps. The owner signs in at OpenAI, in
 * their own browser, and allows it. What is asked here then counts toward the
 * plan's own limits.
 *
 * OpenAI only sends the browser back to an address on the device it runs on, so
 * the app catches that address, or the owner pastes it, and hands it over here.
 * This Worker trades it for the sign-in and keeps that encrypted beside the
 * banks' logins, so every device and the nightly jobs share one link. The app
 * never holds it.
 */

const ACCOUNTS = 'https://auth.openai.com/api/accounts';

/** The right to use the plan. The owner can turn it off on OpenAI's page and still sign in. */
const PLAN_USE = 'chatgpt.tokens.use.direct';

/** Rows for bank connections start with "conn_", so these can't be taken for one. */
const PLAN = 'ai-plan:openai';
const SIGN_IN = 'ai-plan:sign-in';

const MINUTE = 60_000;
/** How long a started sign-in may take. */
const SIGN_IN_LASTS = 15 * MINUTE;
/** An answer doesn't start with a sign-in about to run out. */
const RENEW_EARLY = 5 * MINUTE;

const time = (deps: AiDeps): number => (deps.now?.() ?? new Date()).getTime();

/** OpenAI, or its stand-in on this computer in the browser tests. */
const standIn = (env: Env): string | undefined =>
  localSampleSeedEnabled(env) ? env.CHATGPT_STAND_IN_URL : undefined;
const accountsUrl = (env: Env) => standIn(env) ?? ACCOUNTS;

/** Where a plan's questions go, with the sign-in as the key. */
export const planService = (env: Env, key: string): Service => ({
  provider: 'chatgpt_plan',
  url: standIn(env) ?? OPENAI_URL,
  key,
});

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const secret = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

const SIGN_IN_WAIT = 20_000;

/** Asks OpenAI's sign-in service. Throws only when no answer came. */
async function ask(env: Env, deps: AiDeps, path: string, form: Record<string, string>) {
  const res = await (deps.fetch ?? fetch)(`${accountsUrl(env)}${path}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(SIGN_IN_WAIT),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { ok: res.ok, status: res.status, body: body ?? {} };
}

interface Tokens {
  access: string;
  refresh: string | undefined;
  expires: string;
  mayUsePlan: boolean;
}

/** How long OpenAI's sign-ins last, for an answer that leaves it out. */
const USUAL_SECONDS = 3600;

function tokensIn(body: Record<string, unknown>, now: number): Tokens | null {
  const { access_token: access, refresh_token: refresh, expires_in: said, scope } = body;
  if (typeof access !== 'string' || !access) return null;
  const seconds = Number(said) > 0 ? Number(said) : USUAL_SECONDS;
  return {
    access,
    refresh: typeof refresh === 'string' && refresh ? refresh : undefined,
    expires: nowIso(new Date(now + seconds * 1000)),
    // A renewal that doesn't repeat what was allowed hasn't changed it.
    mayUsePlan: typeof scope === 'string' ? scope.split(/\s+/).includes(PLAN_USE) : true,
  };
}

/** Whose plan it is, to show in Settings. It came straight from OpenAI, so its signature adds nothing. */
function accountIn(idToken: unknown, clientId: string, nonce: string): string | null {
  try {
    const middle = String(idToken).split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(middle), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const isOurs = [claims.aud].flat().includes(clientId) && claims.nonce === nonce;
    return isOurs && typeof claims.email === 'string' ? claims.email.slice(0, 200) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

/** Makes OpenAI's sign-in page address. What proves the answer is ours stays here. */
export async function startPlanLink(
  env: Env,
  deps: AiDeps,
  port = 1455,
): Promise<AiPlanStartResponse> {
  // OpenAI tells installations apart by a made-up id that stays the same.
  const before = await loadCredentials(env, SIGN_IN).catch((): Credentials => ({}));
  const host = before.host ?? crypto.randomUUID();
  // The id it gave the last link. With it, signing in again keeps the same Passbook in ChatGPT's
  // settings, and the limit set for it there. It is tried once: when that sign-in never comes
  // back, the next one starts afresh.
  const known: Credentials = before.clientId ? { asked: before.clientId } : {};
  const [verifier, state, nonce] = [secret(), secret(), secret()];
  const returnsTo = `http://127.0.0.1:${port}/auth/callback`;
  await saveCredentials(
    env,
    SIGN_IN,
    { host, ...known, verifier, state, nonce, returnsTo, startedAt: nowIso(new Date(time(deps))) },
    { replace: true },
  );
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const query = new URLSearchParams({
    // The first link signs itself up under this name, and gets an id of its own back.
    ...(known.asked
      ? { client_id: known.asked }
      : { client_id: 'dynamic_agent_client', agent_name_hint: 'Passbook' }),
    ext_agent_host_id: `urn:uuid:${host}`,
    response_type: 'code',
    redirect_uri: returnsTo,
    resource: OPENAI_URL,
    scope: `openid profile email offline_access resource.invoke ${PLAN_USE}`,
    state,
    code_challenge: toBase64Url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
    nonce,
  });
  return { url: `${accountsUrl(env)}/authorize?${query.toString()}`, returnsTo };
}

/** Browsers leave "http://" out of what they show, and some out of what they copy. */
function addressIn(text: string): URL | null {
  try {
    return new URL(/^127\.0\.0\.1:/.test(text) ? `http://${text}` : text);
  } catch {
    return null;
  }
}

/** Trades the address the browser ended on for a sign-in, checks that it works and keeps it. */
export async function finishPlanLink(env: Env, deps: AiDeps, address: string): Promise<void> {
  const started = await loadCredentials(env, SIGN_IN).catch((): Credentials => ({}));
  const { host, verifier, state, nonce, returnsTo, startedAt } = started;
  const now = time(deps);
  if (!host || !verifier || !state || !nonce || !returnsTo || !startedAt)
    throw badRequest('No sign-in is under way. Start it again.', 'plan_not_started');
  if (now - Date.parse(startedAt) > SIGN_IN_LASTS)
    throw badRequest('That sign-in took too long. Start it again.', 'plan_too_late');
  const back = addressIn(address.trim());
  if (!back || back.origin + back.pathname !== returnsTo)
    throw badRequest(
      `That isn't the address of the last page. It starts with ${returnsTo}`,
      'plan_address',
    );
  const got = back.searchParams;
  if (!safeEqual(got.get('state') ?? '', state))
    throw badRequest('That address is from an earlier sign-in. Start again.', 'plan_other');

  // One address, one try.
  await saveCredentials(env, SIGN_IN, { host }, { replace: true });
  const code = got.get('code');
  const clientId = got.get('client_id')?.trim() || started.asked;
  if (got.has('error') || !code || !clientId)
    throw badRequest(
      got.get('error') === 'access_denied'
        ? "You didn't allow it on ChatGPT's page, so nothing was linked."
        : 'ChatGPT stopped the sign-in. Start it again.',
      'plan_declined',
    );

  const answer = await ask(env, deps, '/oauth/token', {
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: returnsTo,
    resource: OPENAI_URL,
  }).catch((e: unknown) => {
    throw onTheWay('chatgpt_plan', e, SIGN_IN_WAIT);
  });
  const tokens = answer.ok ? tokensIn(answer.body, now) : null;
  if (!tokens?.refresh)
    throw badRequest('ChatGPT did not accept that sign-in. Start it again.', 'plan_declined');
  if (!tokens.mayUsePlan)
    throw badRequest(
      'You signed in, but using your plan was not allowed on that page. Start again and allow it.',
      'plan_not_allowed',
    );

  // An account without a plan for this is told so now. Any other trouble with the list can wait.
  const models = await openAiModels(planService(env, tokens.access), deps).catch((e: unknown) => {
    if (e instanceof AiNotAllowedError) throw e;
    return [] as AiModel[];
  });
  const kept: Credentials = {
    clientId,
    access: tokens.access,
    refresh: tokens.refresh,
    expires: tokens.expires,
    linkedAt: nowIso(new Date(now)),
    usual: usualIn(models),
  };
  const account = accountIn(answer.body.id_token, clientId, nonce);
  if (account) kept.account = account;
  await alone(env, deps, async () => {
    const old = await loadCredentials(env, PLAN).catch((): Credentials => ({}));
    await saveCredentials(env, PLAN, kept, { replace: true });
    await saveCredentials(env, SIGN_IN, { host, clientId }, { replace: true });
    if (old.refresh) deps.waitUntil?.(revoke(env, deps, old));
  });
}

// ---------------------------------------------------------------------------
// Staying signed in
// ---------------------------------------------------------------------------

const LEASE = 'worker:ai-plan';
const LEASE_LASTS = MINUTE;
const WAITS = [300, 700, 1_500, 2_500, 4_000, 6_000];

/**
 * One at a time over every running copy of this Worker, and to the end even
 * when the app stops waiting. Each renewal makes the sign-in before it
 * worthless, so two at once, or one that is cut off before it is saved, would
 * end the link.
 */
async function alone<T>(env: Env, deps: AiDeps, work: () => Promise<T>): Promise<T> {
  const mine = newId('plan');
  for (const wait of [...WAITS, null]) {
    const now = time(deps);
    const claimed = await env.DB.prepare(
      `INSERT INTO idempotency_keys (key, scope, subject_id, created_at) VALUES (?, 'ai_plan', ?, ?)
       ON CONFLICT (key) DO UPDATE SET subject_id = excluded.subject_id, created_at = excluded.created_at
       WHERE idempotency_keys.created_at <= ? RETURNING subject_id`,
    )
      .bind(LEASE, mine, nowIso(new Date(now)), nowIso(new Date(now - LEASE_LASTS)))
      .first();
    if (claimed) {
      const run = (async () => {
        try {
          return await work();
        } finally {
          await env.DB.prepare('DELETE FROM idempotency_keys WHERE key = ? AND subject_id = ?')
            .bind(LEASE, mine)
            .run();
        }
      })();
      deps.waitUntil?.(run.catch(() => {}));
      return run;
    }
    if (wait !== null) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw planBusy();
}

async function keptPlan(env: Env): Promise<Credentials> {
  // The secret it was encrypted with may be another one now.
  const kept = await loadCredentials(env, PLAN).catch((): Credentials => ({ ended: 'yes' }));
  if (kept.ended) throw planEnded();
  if (!kept.access) throw planNotLinked();
  return kept;
}

/** Answers to a renewal that mean the link is over. Any other trouble may pass. */
const OVER = new Set([
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
  'invalid_refresh_token',
  'token_expired',
  'expired_token',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_not_found',
  'refresh_token_reused',
  'refresh_token_revoked',
]);

/** OAuth puts the code in `error` as text. OpenAI also puts it inside an object. */
function codesIn(body: Record<string, unknown>): string[] {
  const inside = [body, body.error, body.detail].map((o) => (o as { code?: unknown } | null)?.code);
  return [body.error, ...inside].filter((c) => typeof c === 'string');
}

async function renew(
  env: Env,
  deps: AiDeps,
  kept: Credentials,
  refused?: string,
): Promise<Credentials> {
  const answer = await ask(env, deps, '/oauth/token', {
    grant_type: 'refresh_token',
    client_id: kept.clientId!,
    refresh_token: kept.refresh!,
    resource: OPENAI_URL,
  }).catch(() => null);
  const tokens = answer?.ok ? tokensIn(answer.body, time(deps)) : null;
  if (tokens?.mayUsePlan) {
    const { access, refresh = kept.refresh!, expires } = tokens;
    const next = { ...kept, access, refresh, expires };
    const save = () => saveCredentials(env, PLAN, next, { replace: true });
    // The old one is worth nothing from here on, so a hiccup in the database gets a second try.
    await save().catch(save);
    return next;
  }
  const codes = answer ? codesIn(answer.body) : [];
  if (tokens || codes.some((c) => OVER.has(c))) {
    const { linkedAt, account } = kept;
    await saveCredentials(
      env,
      PLAN,
      { ended: 'yes', ...(linkedAt ? { linkedAt } : {}), ...(account ? { account } : {}) },
      { replace: true },
    );
    throw planEnded();
  }
  // Trouble on the way there. What is left of the one in use may still do.
  if (kept.access !== refused && Date.parse(kept.expires!) - time(deps) > MINUTE / 2) return kept;
  throw planNotRenewed(answer?.status ?? null, codes[0]);
}

export interface PlanAccess {
  token: string;
  /** The model that answers when none is picked. */
  usual: string | undefined;
}

/** The sign-in to send with a question, renewed first when it is about to run out or was `refused`. */
export async function planAccess(env: Env, deps: AiDeps, refused?: string): Promise<PlanAccess> {
  const works = (k: Credentials) =>
    k.access !== refused && Date.parse(k.expires!) - time(deps) > RENEW_EARLY;
  let kept = await keptPlan(env);
  if (!works(kept))
    kept = await alone(env, deps, async () => {
      // Another request may have renewed it while this one waited its turn.
      const now = await keptPlan(env);
      return works(now) ? now : renew(env, deps, now, refused);
    });
  return { token: kept.access!, usual: kept.usual };
}

/** OpenAI ends a link that isn't used for a month, so an idle one is renewed once a week. */
export async function keepPlanLinked(env: Env, deps: AiDeps): Promise<void> {
  const idle = await env.DB.prepare(
    'SELECT 1 FROM connection_credentials WHERE connection_id = ? AND updated_at < ?',
  )
    .bind(PLAN, nowIso(new Date(time(deps) - 7 * 24 * 60 * MINUTE)))
    .first();
  // With AI off in Settings, nothing at all goes to an AI service.
  if (!idle || !(await getSettings(env.DB)).aiEnabled) return;
  await planAccess(env, deps).catch(() => {});
}

// ---------------------------------------------------------------------------
// What Settings shows
// ---------------------------------------------------------------------------

/** The model for when none is picked: the usual one, or the first OpenAI lists when the plan lacks it. */
export const usualIn = (models: AiModel[]): string =>
  models.some((m) => m.id === CHATGPT_MODEL) ? CHATGPT_MODEL : (models[0]?.id ?? CHATGPT_MODEL);

/** Plans gain and lose models, so what the list says now is kept for the next question. */
export async function keepUsual(env: Env, deps: AiDeps, usual: string): Promise<void> {
  await alone(env, deps, async () => {
    const kept = await loadCredentials(env, PLAN);
    if (kept.access) await saveCredentials(env, PLAN, { ...kept, usual }, { replace: true });
  });
}

export async function planStatus(
  env: Env,
): Promise<{ plan: AiPlan | null; usual: string | undefined }> {
  const kept = await loadCredentials(env, PLAN).catch((): Credentials => ({ ended: 'yes' }));
  if (!kept.access && !kept.ended) return { plan: null, usual: undefined };
  return {
    plan: {
      account: kept.account ?? null,
      linkedAt: kept.linkedAt ?? '',
      ended: Boolean(kept.ended),
    },
    usual: kept.usual,
  };
}

const revoke = (env: Env, deps: AiDeps, kept: Credentials): Promise<boolean> =>
  ask(env, deps, '/oauth/revoke', {
    token: kept.refresh!,
    token_type_hint: 'refresh_token',
    client_id: kept.clientId!,
  }).then(
    (a) => a.ok,
    () => false,
  );

/** Forgets the link. False when OpenAI could not be told. */
export async function endPlanLink(env: Env, deps: AiDeps): Promise<boolean> {
  return alone(env, deps, async () => {
    const kept = await loadCredentials(env, PLAN).catch((): Credentials => ({}));
    await deleteCredentials(env, PLAN);
    // The next one may be for another account.
    const { host } = await loadCredentials(env, SIGN_IN).catch((): Credentials => ({}));
    if (host) await saveCredentials(env, SIGN_IN, { host }, { replace: true });
    return kept.refresh ? revoke(env, deps, kept) : true;
  });
}
