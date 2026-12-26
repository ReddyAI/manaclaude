import {
  USUAL_THINKING,
  type AiModelsResponse,
  type AiProvider,
  type Settings,
} from '@manaclaude/shared';
import type { Env } from '../env';
import { anthropic, anthropicModels } from './anthropic';
import { cloudflare, cloudflareBrain, cloudflareModels } from './cloudflare';
import { isJsonObject, parseJsonReply } from './json';
import { withSavedKey } from './keys';
import {
  CHATGPT_MODEL,
  GEMINI_URL,
  OPENAI_URL,
  openAi,
  openAiModels,
  type Service,
} from './openai';
import { keepUsual, planAccess, planService, usualIn } from './plan';
import { garbled, noAnswer, noKey, noText, planNotLinked } from './trouble';
import {
  AiDisabledError,
  AiUnavailableError,
  type AiClient,
  type AiDeps,
  type AiRequest,
  type Brain,
} from './types';

export * from './types';

/**
 * One AI layer for every in-app AI feature. Workers AI is the default (free
 * allowance, inputs aren't used for training). Claude, ChatGPT, paid Gemini or
 * another service are used only when chosen in Settings and given a key, in the
 * app or as a Worker secret. ChatGPT can also be paid by the owner's own plan,
 * linked in Settings (ai/plan.ts). Free tiers whose terms allow training on or
 * human review of inputs are never used.
 *
 * settings.aiEnabled = false stops every call: getAi() throws AiDisabledError
 * before anything leaves the Worker.
 */

/** Used when nothing is picked in Settings. Cloudflare's are in ai/cloudflare.ts. */
export const DEFAULT_MODELS = {
  anthropic: 'claude-opus-5-6',
  openai: CHATGPT_MODEL,
  // Google moves this name on to its newest one.
  gemini: 'gemini-flash-latest',
} as const;

function usualModel(env: Env, provider: Exclude<AiProvider, 'workers_ai'>): string {
  switch (provider) {
    case 'anthropic':
      return env.ANTHROPIC_MODEL ?? DEFAULT_MODELS.anthropic;
    case 'openai':
    case 'openai_compatible':
      return env.OPENAI_MODEL ?? DEFAULT_MODELS.openai;
    case 'chatgpt_plan':
      return env.CHATGPT_PLAN_MODEL ?? DEFAULT_MODELS.openai;
    case 'gemini_paid':
      return DEFAULT_MODELS.gemini;
  }
}

/** The model in use, and how hard it thinks over what the owner asks. */
export function brainFor(env: Env, settings: Settings): Brain {
  const provider = settings.aiProvider;
  const picked = settings.aiChoices?.[provider];
  if (provider === 'workers_ai') return cloudflareBrain(env, picked);
  return {
    model: picked?.model ?? usualModel(env, provider),
    thinking: picked?.thinking ?? (provider === 'openai_compatible' ? null : USUAL_THINKING),
  };
}

export async function completeJson<T>(ai: AiClient, req: AiRequest): Promise<T> {
  const text = await ai.complete(req);
  try {
    return parseJsonReply<T>(text);
  } catch {
    throw garbled(ai.provider, text);
  }
}

// ---------------------------------------------------------------------------
// Workers AI
// ---------------------------------------------------------------------------

export function aiUsageDay(deps: AiDeps): string {
  return deps.today ?? new Date().toISOString().slice(0, 10);
}

export function workersAiDailyLimit(env: Env): number {
  const limit = Number(env.AI_DAILY_CALL_LIMIT ?? '300');
  return Number.isSafeInteger(limit) && limit >= 0 ? limit : 0;
}

// Count in-flight requests so two devices cannot spend the last call together.
// A refused request never changes the counter, even on the first call of the day.
async function reserveWorkersAiCall(env: Env, day: string): Promise<void> {
  const limit = workersAiDailyLimit(env);
  const reserved = await env.DB.prepare(
    `INSERT INTO ai_usage (day, provider, calls)
     SELECT ?1, 'workers_ai', 1 WHERE ?2 > 0
     ON CONFLICT (day, provider) DO UPDATE SET calls = calls + 1 WHERE calls < ?2
     RETURNING calls`,
  )
    .bind(day, limit)
    .first();
  if (!reserved) {
    throw new AiUnavailableError(
      `Today's Workers AI allowance (${limit} calls) is used up. Try again tomorrow.`,
    );
  }
}

/**
 * The AI client for the current settings. Throws AiDisabledError when AI is
 * off, so callers can't forget the switch.
 */
export async function getAi(env: Env, settings: Settings, deps: AiDeps = {}): Promise<AiClient> {
  if (!settings.aiEnabled) throw new AiDisabledError();
  if (deps.client) return deps.client;
  const { provider, complete } = clientFor(
    await withSavedKey(env, settings.aiProvider, deps),
    settings,
    deps,
  );
  return {
    provider,
    async complete(req) {
      const day = provider === 'workers_ai' ? aiUsageDay(deps) : null;
      if (day !== null) await reserveWorkersAiCall(env, day);
      try {
        const text = await complete(req);
        if (typeof text !== 'string' || !text.trim()) throw noText(provider);
        if (req.schema && !isJsonObject(text)) throw garbled(provider, text);
        return text;
      } catch (error) {
        if (day !== null) {
          // Release the reservation on its original day even if the call crossed midnight.
          await env.DB.prepare(
            "UPDATE ai_usage SET calls = calls - 1 WHERE day = ? AND provider = 'workers_ai' AND calls > 0",
          )
            .bind(day)
            .run();
        }
        // SDK and network errors can include request data. Only expose messages we wrote.
        if (error instanceof AiUnavailableError) throw error;
        throw noAnswer(provider, error);
      }
    },
  };
}

/** The services that speak OpenAI's language, or null when the key (or the address) is missing. */
function serviceFor(env: Env, provider: AiProvider, deps: AiDeps): Service | null {
  const at = (url: string | undefined, key: string | undefined): Service | null =>
    url && key ? { provider, url: url.replace(/\/+$/, ''), key } : null;
  if (provider === 'openai') return at(OPENAI_URL, env.OPENAI_API_KEY);
  if (provider === 'chatgpt_plan') {
    const token = env.CHATGPT_PLAN_TOKEN;
    if (!token) return null;
    // OpenAI can end a sign-in before its time, and a new one may then still be had.
    const renew = async () => (await planAccess(env, deps, token)).token;
    return { ...planService(env, token), renew };
  }
  // Paid key only: Gemini's free tier lets reviewers read inputs, so it is never used.
  if (provider === 'gemini_paid') return at(GEMINI_URL, env.GEMINI_API_KEY);
  return at(env.OPENAI_BASE_URL, env.OPENAI_API_KEY);
}

function clientFor(env: Env, settings: Settings, deps: AiDeps): AiClient {
  const provider = settings.aiProvider;
  const brain = brainFor(env, settings);
  if (provider === 'workers_ai') return cloudflare(env, brain);
  if (provider === 'anthropic') {
    if (!env.ANTHROPIC_API_KEY) throw noKey(provider);
    return anthropic(env.ANTHROPIC_API_KEY, brain, deps);
  }
  const service = serviceFor(env, provider, deps);
  if (!service) throw provider === 'chatgpt_plan' ? planNotLinked() : noKey(provider);
  return openAi(service, brain, deps);
}

/** The AI client, or null when AI is off or not set up. Jobs use this to fall back to rules. */
export async function tryGetAi(
  env: Env,
  settings: Settings,
  deps: AiDeps = {},
): Promise<AiClient | null> {
  return getAi(env, settings, deps).catch(() => null);
}

/** What a service offers the key in `env`. Asking for it is also how a new key is checked. */
export async function listModels(
  env: Env,
  provider: AiProvider,
  deps: AiDeps = {},
): Promise<AiModelsResponse> {
  if (provider === 'workers_ai')
    return { provider, ...(await cloudflareModels(env, aiUsageDay(deps))) };
  const usual = usualModel(env, provider);
  try {
    if (provider === 'anthropic') {
      if (!env.ANTHROPIC_API_KEY) throw noKey(provider);
      return { provider, usual, models: await anthropicModels(env.ANTHROPIC_API_KEY, deps) };
    }
    const service = serviceFor(env, provider, deps);
    if (!service) throw provider === 'chatgpt_plan' ? planNotLinked() : noKey(provider);
    const models = await openAiModels(service, deps);
    if (provider !== 'chatgpt_plan') return { provider, usual, models };
    const now = usualIn(models);
    if (now !== env.CHATGPT_PLAN_MODEL) await keepUsual(env, deps, now);
    return { provider, usual: now, models };
  } catch (error) {
    if (error instanceof AiUnavailableError) throw error;
    throw noAnswer(provider, error);
  }
}
