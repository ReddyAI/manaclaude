import {
  THINKING_WAIT_MS,
  aiModelName,
  type AiModel,
  type AiProvider,
  type ThinkingLevel,
} from '@manaclaude/shared';
import { toBase64 } from './base64';
import { LevelRefused, roomFor, withThinking } from './thinking';
import { declined, noText, ranOut, refused } from './trouble';
import {
  AiUnavailableError,
  type AiClient,
  type AiDeps,
  type AiRequest,
  type Brain,
  type JsonSchema,
} from './types';

/** ChatGPT, and the services that speak the same language: paid Gemini, or any other by its address. */

export const OPENAI_URL = 'https://api.openai.com/v1';
export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

export interface Service {
  provider: AiProvider;
  /** Without a slash at the end. */
  url: string;
  key: string;
}

interface Problem {
  message?: string;
  param?: string | null;
  code?: string | null;
}

type Answer = { reply: unknown; problem?: undefined } | { status: number; problem: Problem };

const about = (p: Problem): string => `${p.param ?? ''} ${p.message ?? ''}`;

async function call(
  service: Service,
  deps: AiDeps,
  path: string,
  init: RequestInit,
): Promise<Answer> {
  const res = await (deps.fetch ?? fetch)(`${service.url}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${service.key}` },
  });
  if (res.ok) return { reply: (await res.json()) as unknown };
  const body = (await res.json().catch(() => null)) as { error?: Problem } | null;
  return { status: res.status, problem: body?.error ?? {} };
}

/** Strict answers need every field listed as required and no others allowed, all the way down. */
export function isStrict(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return true;
  const s = schema as Partial<JsonSchema> & { items?: unknown };
  if (s.properties) {
    const names = Object.keys(s.properties);
    if (s.additionalProperties !== false || names.some((n) => !s.required?.includes(n)))
      return false;
    return Object.values(s.properties).every(isStrict);
  }
  return isStrict(s.items);
}

const imageUrl = (image: NonNullable<AiRequest['image']>) =>
  `data:${image.mediaType};base64,${toBase64(image.data)}`;

/** How the two ways of asking differ: where the request goes, what it holds and how the answer reads. */
interface Way {
  path: string;
  body(req: AiRequest, room: number, level: ThinkingLevel | null, strict: boolean): object;
  read(reply: unknown): { text: string; cut?: boolean; declined?: boolean };
}

const responses: Way = {
  path: '/responses',
  body: (req, room, level, strict) => ({
    instructions: req.system,
    input: [
      {
        role: 'user',
        content: [
          ...(req.pdf
            ? [
                {
                  type: 'input_file',
                  filename: req.pdf.fileName,
                  file_data: `data:application/pdf;base64,${toBase64(req.pdf.data)}`,
                },
              ]
            : []),
          ...(req.image
            ? [{ type: 'input_image', detail: 'auto', image_url: imageUrl(req.image) }]
            : []),
          { type: 'input_text', text: req.prompt },
        ],
      },
    ],
    max_output_tokens: room,
    ...(level ? { reasoning: { effort: level } } : {}),
    ...(req.schema
      ? { text: { format: { type: 'json_schema', name: 'result', schema: req.schema, strict } } }
      : {}),
    // Without this, OpenAI keeps every request and answer in the account for a month.
    store: false,
  }),
  read(reply) {
    const r = reply as {
      incomplete_details?: { reason?: string } | null;
      output?: { content?: { type?: string; text?: string }[] }[];
    };
    const parts = (r.output ?? []).flatMap((o) => o.content ?? []);
    return {
      text: parts.map((p) => (p.type === 'output_text' ? (p.text ?? '') : '')).join(''),
      cut: r.incomplete_details?.reason === 'max_output_tokens',
      declined:
        r.incomplete_details?.reason === 'content_filter' ||
        parts.some((p) => p.type === 'refusal'),
    };
  },
};

const chat: Way = {
  path: '/chat/completions',
  body: (req, room, level) => ({
    messages: [
      { role: 'system', content: req.system },
      {
        role: 'user',
        content: req.image
          ? [
              { type: 'text', text: req.prompt },
              { type: 'image_url', image_url: { url: imageUrl(req.image) } },
            ]
          : req.prompt,
      },
    ],
    max_completion_tokens: room,
    ...(level ? { reasoning_effort: level } : {}),
    ...(req.schema
      ? {
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'result', schema: req.schema, strict: false },
          },
        }
      : {}),
  }),
  read(reply) {
    const choice = (
      reply as {
        choices?: { finish_reason?: string; message?: { content?: string; refusal?: string } }[];
      }
    ).choices?.[0];
    return {
      text: choice?.message?.content ?? '',
      cut: choice?.finish_reason === 'length',
      declined: choice?.finish_reason === 'content_filter' || Boolean(choice?.message?.refusal),
    };
  },
};

export function openAi(service: Service, brain: Brain, deps: AiDeps): AiClient {
  const { provider } = service;
  const way = provider === 'openai' ? responses : chat;
  const { model } = brain;

  async function send(req: AiRequest, level: ThinkingLevel | null, strict: boolean) {
    const answer = await call(service, deps, way.path, {
      method: 'POST',
      body: JSON.stringify({
        model,
        ...way.body(req, roomFor(req.maxTokens ?? 4000, level), level, strict),
      }),
      signal: AbortSignal.timeout(THINKING_WAIT_MS[level ?? 'medium']),
    });
    if (answer.problem === undefined) return way.read(answer.reply);
    const { status, problem } = answer;
    if (status === 400) {
      if (level && /reasoning|effort/i.test(about(problem)))
        throw new LevelRefused(problem.code === 'unsupported_parameter');
      if (strict && /schema|format/i.test(about(problem))) return send(req, level, false);
    }
    throw refused(provider, status, problem.code === 'insufficient_quota');
  }

  return {
    provider,
    async complete(req) {
      if (req.pdf && way !== responses)
        throw new AiUnavailableError(
          'Reading a PDF needs Claude, ChatGPT or Cloudflare. Pick one in Settings, AI.',
        );
      let used: ThinkingLevel | null = null;
      // Another service may know nothing of levels, so it is only sent one that was picked.
      const wanted = req.asked || brain.thinking === null ? brain.thinking : 'low';
      const answer = await withThinking(model, wanted, (level) => {
        used = level;
        return send(req, level, way === responses && isStrict(req.schema));
      });
      if (answer.declined) throw declined(provider);
      if (answer.cut && (req.schema || !answer.text)) throw ranOut(provider);
      if (!answer.text) throw noText(provider);
      req.onUsed?.({ model, thinking: used });
      return answer.text;
    },
  };
}

/** Which of a maker's models are for general use. The ones before these don't think before they answer. */
const FAMILY: Partial<Record<AiProvider, { id: RegExp; from: number }>> = {
  openai: { id: /^gpt-\d/, from: 5 },
  gemini_paid: { id: /^gemini-\d/, from: 2.5 },
};

/** For sound, pictures, code or one profession, or a copy frozen on a date: not for running this app. */
const SPECIAL =
  /audio|realtime|transcribe|tts|image|vision|video|live|embedding|robotics|computer|search|codex|cyber|healthcare|law|rosalind|chat|latest|\d{4}/;

const version = (id: string): number => Number(/\d+(?:\.\d+)?/.exec(id)?.[0] ?? 0);

/** The models this key may use. A maker's own list is cut down to the ones that fit, newest first. */
export async function openAiModels(service: Service, deps: AiDeps): Promise<AiModel[]> {
  const answer = await call(service, deps, '/models', { signal: AbortSignal.timeout(20_000) });
  if (answer.problem !== undefined) {
    // Not every service has a list. Its models then go by the name you type.
    if (service.provider === 'openai_compatible' && [404, 405].includes(answer.status)) return [];
    throw refused(service.provider, answer.status, answer.problem.code === 'insufficient_quota');
  }
  const found = ((answer.reply as { data?: { id?: unknown; created?: number }[] }).data ?? [])
    .filter((m): m is { id: string; created?: number } => typeof m.id === 'string')
    .map((m) => ({ id: m.id.replace(/^models\//, ''), created: m.created ?? 0 }));
  const make = (list: typeof found): AiModel[] =>
    list.map((m) => ({ id: m.id, name: aiModelName(m.id), thinking: null }));
  const family = FAMILY[service.provider];
  if (!family) return make(found.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 500));
  return make(
    found
      .filter((m) => family.id.test(m.id) && version(m.id) >= family.from && !SPECIAL.test(m.id))
      .sort(
        (a, b) =>
          version(b.id) - version(a.id) || b.created - a.created || a.id.localeCompare(b.id),
      ),
  );
}
