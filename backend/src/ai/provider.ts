import {
  USUAL_THINKING,
  type AiModelsResponse,
  type AiProvider,
  type Settings,
} from '@manaclaude/shared';
import type { Env } from '../env';
import { anthropic, anthropicModels } from './anthropic';
import { toBase64 } from './base64';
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

/** Used when nothing is picked in Settings. */
export const DEFAULT_MODELS = {
  workersText: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  workersVision: '@cf/meta/llama-4-scout-17b-16e-instruct',
  anthropic: 'claude-opus-5-6',
  openai: CHATGPT_MODEL,
  // Google moves this name on to its newest one.
  gemini: 'gemini-flash-latest',
} as const;

function usualModel(env: Env, provider: AiProvider): string {
  switch (provider) {
    case 'workers_ai':
      return env.AI_TEXT_MODEL ?? DEFAULT_MODELS.workersText;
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
  const usual = usualModel(env, provider);
  if (provider === 'workers_ai') return { model: usual, thinking: null };
  const picked = settings.aiChoices?.[provider];
  return {
    model: picked?.model ?? usual,
    thinking: picked?.thinking ?? (provider === 'openai_compatible' ? null : USUAL_THINKING),
  };
}

/** Parses the reply as JSON, tolerating a fenced block or text around one object. */
export function parseJsonReply<T>(text: string): T {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) return JSON.parse(fenced[1]!) as T;
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1)) as T;
    throw new Error('The AI reply was not JSON.');
  }
}

export async function completeJson<T>(ai: AiClient, req: AiRequest): Promise<T> {
  const text = await ai.complete(req);
  try {
    return parseJsonReply<T>(text);
  } catch {
    throw garbled(ai.provider);
  }
}

function isJsonObject(text: string): boolean {
  try {
    const value = parseJsonReply<unknown>(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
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

function workersAi(env: Env): AiClient {
  const binding = env.AI;
  if (!binding) throw new AiUnavailableError('Workers AI is not bound to this Worker.');
  return {
    provider: 'workers_ai',
    async complete(req) {
      let prompt = req.prompt;
      if (req.pdf) {
        if (!binding.toMarkdown) throw new AiUnavailableError('Workers AI cannot read PDFs here.');
        const [doc] = await binding.toMarkdown([
          { name: req.pdf.fileName, blob: new Blob([req.pdf.data], { type: 'application/pdf' }) },
        ]);
        if (!doc || doc.error || !doc.data)
          throw new AiUnavailableError('Could not read text from this PDF.');
        prompt = `${req.prompt}\n\nStatement text:\n${doc.data}`;
      }
      const userContent: unknown = req.image
        ? [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:${req.image.mediaType};base64,${toBase64(req.image.data)}`,
              },
            },
          ]
        : prompt;
      const inputs: Record<string, unknown> = {
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: userContent },
        ],
        max_tokens: req.maxTokens ?? 2048,
      };
      if (req.schema) inputs.response_format = { type: 'json_schema', json_schema: req.schema };
      const model = req.image
        ? (env.AI_VISION_MODEL ?? DEFAULT_MODELS.workersVision)
        : usualModel(env, 'workers_ai');
      const out = (await binding.run(model, inputs)) as { response?: unknown };
      req.onUsed?.({ model, thinking: null });
      if (typeof out?.response === 'string') return out.response;
      if (req.schema && out?.response != null) return JSON.stringify(out.response);
      throw new AiUnavailableError('Workers AI returned no answer.');
    },
  };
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
        if (req.schema && !isJsonObject(text)) throw garbled(provider);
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
        throw noAnswer(provider);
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
  if (provider === 'workers_ai') return workersAi(env);
  const brain = brainFor(env, settings);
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
  const usual = usualModel(env, provider);
  if (provider === 'workers_ai') return { provider, usual, models: [] };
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
    throw noAnswer(provider);
  }
}
