import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  AI_PROVIDERS,
  type AiKeyRequest,
  type AiPlanEndResponse,
  type AiPlanFinishRequest,
  type AiPlanStartRequest,
  type AiPlanStartResponse,
  type AiStatusResponse,
  type AiTryRequest,
} from '@manaclaude/shared';
import type { Env } from '../env';
import type { AppDeps } from './app';
import { practise } from '../ai/assistant';
import {
  KEYED_PROVIDERS,
  forgetAiKey,
  keyStatus,
  saveAiKey,
  withKey,
  withSavedKey,
} from '../ai/keys';
import { endPlanLink, finishPlanLink, planStatus, startPlanLink } from '../ai/plan';
import { aiUsageDay, brainFor, listModels, workersAiDailyLimit } from '../ai/provider';
import { getSettings } from '../services/settings';
import { badRequest } from '../util/errors';
import { aiChoice } from './personal-settings';

/**
 * Which AI answers: its key or its linked plan, its model and a try-out
 * (Settings, AI). Which service, which model and how hard it thinks are
 * settings like any other (PATCH /v1/settings). A key or a sign-in goes in
 * here and never comes out again.
 */

type AppEnv = { Bindings: Env; Variables: { deps: AppDeps } };
type C = Context<AppEnv>;

/** No key has spaces or line ends in it, and one that does would break the request it is sent with. */
const key = z
  .string()
  .trim()
  .min(8, 'That is too short for a key.')
  .max(400, 'That is too long for a key.')
  .regex(/^[\x21-\x7E]+$/, 'A key has no spaces or special letters. Copy it again.');

/** Encrypted on its way, except to a service on the same computer (tests). */
const address = z
  .string()
  .trim()
  .max(300)
  .regex(
    /^(https:\/\/[^\s?#@]+|http:\/\/127\.0\.0\.1:\d+(\/[^\s?#@]*)?)$/i,
    'Use an address that starts with https://.',
  );

const keySchema = z.object({ key, address: address.optional() }).strict();

/** A port an app may listen on, for the browser to come back to. */
const planStartSchema = z.object({ port: z.number().int().min(1024).max(65_535).optional() });
const planFinishSchema = z.object({ address: z.string().max(4_000) }).strict();

const trySchema = z.object({ provider: z.enum(AI_PROVIDERS), ...aiChoice.shape }).strict();

async function parse<T extends z.ZodTypeAny>(value: unknown, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(value);
  // The message only: the value at fault may be the key.
  if (!parsed.success)
    throw badRequest(parsed.error.issues[0]?.message ?? 'Invalid body.', 'invalid_body');
  return parsed.data;
}

async function status(c: C): Promise<AiStatusResponse> {
  const [settings, usage, kept, { plan, usual }] = await Promise.all([
    getSettings(c.env.DB),
    c.env.DB.prepare("SELECT calls FROM ai_usage WHERE day = ? AND provider = 'workers_ai'")
      .bind(aiUsageDay(c.get('deps')))
      .first<{ calls: number }>(),
    keyStatus(c.env),
    planStatus(c.env),
  ]);
  const linked = plan !== null && !plan.ended;
  return {
    enabled: settings.aiEnabled,
    provider: settings.aiProvider,
    configured: { ...kept.configured, chatgpt_plan: linked },
    keys: { ...kept.keys, ...(linked ? { chatgpt_plan: 'app' as const } : {}) },
    plan,
    ...brainFor({ ...c.env, CHATGPT_PLAN_MODEL: usual }, settings),
    workersAiCallsToday: usage?.calls ?? 0,
    workersAiDailyLimit: workersAiDailyLimit(c.env),
  };
}

export function registerAiRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;

  app.get('/v1/ai/status', async (c) => c.json(await status(c)));

  app.get('/v1/ai/models', async (c) => {
    const provider = await parse(c.req.query('provider'), z.enum(AI_PROVIDERS));
    const deps = c.get('deps');
    return c.json(await listModels(await withSavedKey(c.env, provider, deps), provider, deps));
  });

  app.put('/v1/ai/keys/:provider', async (c) => {
    const provider = await parse(c.req.param('provider'), z.enum(KEYED_PROVIDERS));
    const sent: AiKeyRequest = await parse(await c.req.json().catch(() => null), keySchema);
    const at = provider === 'openai_compatible' ? sent.address?.replace(/\/+$/, '') : undefined;
    if (provider === 'openai_compatible' && !at)
      throw badRequest('Add the address of the service too.', 'invalid_body');
    // Asking what the key may use says at once whether it was copied right.
    await listModels(withKey(c.env, provider, sent.key, at), provider, c.get('deps'));
    await saveAiKey(c.env, provider, sent.key, at);
    return c.json(await status(c));
  });

  app.delete('/v1/ai/keys/:provider', async (c) => {
    await forgetAiKey(c.env, await parse(c.req.param('provider'), z.enum(KEYED_PROVIDERS)));
    return c.json(await status(c));
  });

  app.post('/v1/ai/plan/start', async (c) => {
    const { port }: AiPlanStartRequest = await parse(
      await c.req.json().catch(() => ({})),
      planStartSchema,
    );
    const started: AiPlanStartResponse = await startPlanLink(c.env, c.get('deps'), port);
    return c.json(started);
  });

  app.post('/v1/ai/plan/finish', async (c) => {
    const { address }: AiPlanFinishRequest = await parse(
      await c.req.json().catch(() => null),
      planFinishSchema,
    );
    await finishPlanLink(c.env, c.get('deps'), address);
    return c.json(await status(c));
  });

  app.delete('/v1/ai/plan', async (c) => {
    const told = await endPlanLink(c.env, c.get('deps'));
    const ended: AiPlanEndResponse = { status: await status(c), told };
    return c.json(ended);
  });

  app.post('/v1/ai/try', async (c) => {
    const { provider, ...choice }: AiTryRequest = await parse(
      await c.req.json().catch(() => null),
      trySchema,
    );
    const settings = await getSettings(c.env.DB);
    return c.json(
      await practise(
        c.env,
        { ...settings, aiProvider: provider, aiChoices: { [provider]: choice } },
        c.get('deps'),
      ),
    );
  });
}
