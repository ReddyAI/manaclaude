import {
  THINKING_WAIT_MS,
  USUAL_THINKING,
  aiModelName,
  levelFor,
  type AiChoice,
  type AiModel,
  type ThinkingLevel,
} from '@manaclaude/shared';
import type { AiBinding, Env } from '../env';
import { isJsonObject } from './json';
import { asChatParts, inWordsOf, readChat, readOutput, type Said } from './openai';
import { roomFor } from './thinking';
import { cloudflareRefused, declined, noText, onTheWay, ranOut } from './trouble';
import { AiUnavailableError, type AiClient, type AiRequest, type Brain } from './types';

/** Workers AI: the models Cloudflare runs, free up to 10,000 neurons a day. */

const LLAMA = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const SCOUT = '@cf/meta/llama-4-scout-17b-16e-instruct';

interface FreeModel {
  id: string;
  note: string;
  /** The levels of thinking it takes. */
  levels?: ThinkingLevel[];
  /** It thinks or it doesn't, without levels in between. */
  thinks?: true;
}

/**
 * The models for text that a free account may use, picked by hand from
 * Cloudflare's catalog and price list on 2026-12-26. Left out are the ones for
 * its paid plan (Kimi, GLM 5, DeepSeek V4, Inkling), the ones that judge or
 * fill in fields and can't talk (Clef, Clairic), and small or special ones.
 */
const FREE_MODELS: FreeModel[] = [
  {
    id: '@cf/openai/gpt-oss-120b',
    levels: ['low', 'medium', 'high'],
    note: 'By OpenAI. Thinks before it answers',
  },
  {
    id: '@cf/qwen/qwen3.8-27b',
    levels: ['low', 'medium', 'xhigh'],
    note: 'By Alibaba. Thinks before it answers, and uses up the free amount the fastest',
  },
  {
    id: '@cf/google/gemma-4-26b-a4b-it',
    thinks: true,
    note: 'By Google. Thinks before it answers, and uses little of the free amount',
  },
  {
    id: '@cf/zai-org/glm-4.7-flash',
    thinks: true,
    note: 'By Z.ai. Thinks before it answers, and uses little of the free amount',
  },
  {
    id: '@cf/openai/gpt-oss-20b',
    levels: ['low', 'medium', 'high'],
    note: 'By OpenAI. The smaller of the two, and it uses less',
  },
  { id: LLAMA, note: 'By Meta. Answers without thinking first' },
  { id: SCOUT, note: 'By Meta. Answers without thinking first. Also reads the receipts' },
];

const known = (id: string): FreeModel | undefined => FREE_MODELS.find((m) => m.id === id);

const usualModel = (env: Env): string => env.AI_TEXT_MODEL ?? LLAMA;

/** The model in use. It thinks only when it is one that is known to take the level. */
export function cloudflareBrain(env: Env, picked: AiChoice | undefined): Brain {
  const model = picked?.model ?? usualModel(env);
  const levels = known(model)?.levels;
  return {
    model,
    thinking: levels ? levelFor(levels, picked?.thinking ?? USUAL_THINKING)! : null,
  };
}

const toOffer = ({ id, note, levels }: FreeModel): AiModel => ({
  id,
  name: aiModelName(id),
  thinking: levels ?? [],
  note,
});

/** The free models that Cloudflare still has. Its own list can't tell which ones are free. */
export async function cloudflareModels(
  env: Env,
  today: string,
): Promise<{ usual: string; models: AiModel[] }> {
  const usual = usualModel(env);
  if (!env.AI) return { usual, models: [] };
  const live = await env.AI.models?.({ task: 'Text Generation', per_page: 100 }).catch(() => null);
  const there = new Set(
    (live ?? [])
      .filter(({ properties }) => {
        const ends = properties?.find((p) => p.property_id === 'planned_deprecation_date')?.value;
        return typeof ends !== 'string' || ends.slice(0, 10) > today;
      })
      .map((m) => m.name),
  );
  const left = FREE_MODELS.filter((m) => there.has(m.id));
  // No list, or one with none of these in it: better all of them than none.
  return { usual, models: (left.length ? left : FREE_MODELS).map(toOffer) };
}

/** Models from before Cloudflare took over OpenAI's form: another name for the room, and the schema without a wrapper. */
const OLDER = /^@hf\/|^@cf\/(meta|mistral|mistralai|ibm-granite|aisingapore)\/|\/qwen[12]/;

/** Newer models that passed over a form for JSON or turned it down, so it isn't tried on them again while this Worker instance lives. */
const inWords = new Set<string>();

type Reply = { response?: unknown; choices?: unknown; output?: unknown } | null | undefined;

/** The answer comes under one of three names, depending on the model. */
function read(reply: Reply): Said {
  if (Array.isArray(reply?.choices)) return readChat(reply);
  if (Array.isArray(reply?.output)) return readOutput(reply);
  const said = reply?.response;
  if (typeof said === 'string') return { texts: said ? [said] : [] };
  return { texts: said == null ? [] : [JSON.stringify(said)] };
}

const FORM_REFUSED = /json.?(mode|schema)|response_format|schema/i;

export function cloudflare(env: Env, brain: Brain): AiClient {
  const binding = env.AI;
  if (!binding) throw new AiUnavailableError('Workers AI is not bound to this Worker.');

  function inputsFor(req: AiRequest, model: string, level: ThinkingLevel | null): object {
    const messages = [
      { role: 'system', content: req.system },
      { role: 'user', content: asChatParts(req) },
    ];
    if (OLDER.test(model))
      return {
        messages,
        max_tokens: req.maxTokens ?? 2048,
        ...(req.schema
          ? { response_format: { type: 'json_schema', json_schema: req.schema } }
          : {}),
      };
    return {
      messages,
      max_completion_tokens: roomFor(req.maxTokens ?? 2048, level),
      ...(level ? { reasoning_effort: level } : {}),
      // It thinks over everything unless told not to, and sorting purchases needs none of that.
      ...(known(model)?.thinks
        ? { chat_template_kwargs: { enable_thinking: Boolean(req.asked) } }
        : {}),
      ...(req.schema
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'result', schema: req.schema },
            },
          }
        : {}),
    };
  }

  async function run(req: AiRequest, model: string, level: ThinkingLevel | null): Promise<Said> {
    const wait = THINKING_WAIT_MS[level ?? 'medium'];
    try {
      const inputs = inputsFor(req, model, level) as Record<string, unknown>;
      return read(
        (await binding!.run(model, inputs, { signal: AbortSignal.timeout(wait) })) as Reply,
      );
    } catch (error) {
      if (req.schema && error instanceof Error && FORM_REFUSED.test(error.message))
        return { texts: [] };
      const refused = cloudflareRefused(model, error);
      if (refused) throw refused;
      throw (error as Error | null)?.name === 'TimeoutError'
        ? onTheWay('workers_ai', error, wait)
        : error;
    }
  }

  return {
    provider: 'workers_ai',
    async complete(sent) {
      const req = sent.pdf ? { ...sent, prompt: await withPdf(binding, sent) } : sent;
      const model = req.image ? (env.AI_VISION_MODEL ?? SCOUT) : brain.model;
      const levels = known(model)?.levels;
      const level = !levels ? null : req.asked ? brain.thinking : levelFor(levels, 'low')!;
      const newer = !OLDER.test(model);
      let said: Said | null = null;
      if (!req.schema || !inWords.has(model)) said = await run(req, model, level);
      if (req.schema && !said?.cut && !said?.declined && !said?.texts.some(isJsonObject)) {
        // It passed over the form or turned it down. Asked in words it may still do it.
        if (newer) inWords.add(model);
        said = await run(inWordsOf(req), model, level);
      }
      if (said!.declined) throw declined('workers_ai');
      const text = req.schema
        ? (said!.texts.findLast(isJsonObject) ?? said!.texts.at(-1))
        : said!.texts.join('\n\n');
      if (said!.cut && (req.schema || !text)) throw ranOut('workers_ai');
      if (!text) throw noText('workers_ai');
      req.onUsed?.({ model, thinking: level });
      return text;
    },
  };
}

/** The question with the text of the PDF under it. */
async function withPdf(binding: AiBinding, req: AiRequest): Promise<string> {
  if (!binding.toMarkdown) throw new AiUnavailableError('Workers AI cannot read PDFs here.');
  const [doc] = await binding.toMarkdown([
    { name: req.pdf!.fileName, blob: new Blob([req.pdf!.data], { type: 'application/pdf' }) },
  ]);
  if (!doc || doc.error || !doc.data)
    throw new AiUnavailableError('Could not read text from this PDF.');
  return `${req.prompt}\n\nStatement text:\n${doc.data}`;
}
