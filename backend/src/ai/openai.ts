import {
  THINKING_LEVELS,
  THINKING_WAIT_MS,
  aiModelName,
  type AiModel,
  type AiProvider,
  type ThinkingLevel,
} from '@manaclaude/shared';
import { toBase64 } from './base64';
import { LevelRefused, roomFor, withThinking } from './thinking';
import { declined, noAnswer, noText, planRefused, ranOut, refused } from './trouble';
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

/** What ChatGPT answers with when nothing is picked. */
export const CHATGPT_MODEL = 'gpt-6.2-sol';

export interface Service {
  provider: AiProvider;
  /** Without a slash at the end. */
  url: string;
  key: string;
  /** Another key, for when this one is turned down before its time. Throws when there is none to be had. */
  renew?: () => Promise<string>;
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
  const send = (key: string) =>
    (deps.fetch ?? fetch)(`${service.url}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    });
  let res = await send(service.key);
  if (res.status === 401 && service.renew) res = await send(await service.renew());
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: Problem } | null;
    return { status: res.status, problem: body?.error ?? {} };
  }
  if (res.body && res.headers.get('content-type')?.includes('text/event-stream'))
    return inPieces(res.body, service.provider);
  return { reply: (await res.json()) as unknown };
}

/** An answer that comes in pieces, put back together. The pieces of text are passed over: each part comes whole at its end. */
async function inPieces(body: ReadableStream<Uint8Array>, provider: AiProvider): Promise<Answer> {
  interface Reply {
    output?: unknown[];
    error?: Problem | null;
  }
  const parts: unknown[] = [];
  const read = (name: string, data: string): Answer | null => {
    if (!data || name.endsWith('.delta')) return null;
    const event = JSON.parse(data) as Problem & {
      type?: string;
      item?: unknown;
      response?: Reply;
      error?: Problem;
    };
    switch (event.type ?? name) {
      case 'response.output_item.done':
        parts.push(event.item);
        return null;
      case 'response.completed':
      case 'response.incomplete': {
        const reply = event.response ?? {};
        return { reply: reply.output?.length ? reply : { ...reply, output: parts } };
      }
      case 'response.failed':
        return { status: 500, problem: event.response?.error ?? {} };
      case 'error':
        return { status: 500, problem: event.error ?? event };
      default:
        return null;
    }
  };

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  let name = '';
  let data = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const text = done ? '\n\n' : decoder.decode(value, { stream: true });
      const lines = (rest + text).split('\n');
      rest = lines.pop()!;
      for (const line of lines.map((l) => l.replace(/\r$/, ''))) {
        if (line.startsWith('event:')) name = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
        else if (line === '') {
          const answer = read(name, data);
          if (answer) return answer;
          [name, data] = ['', ''];
        }
      }
      // Cut off on the way: half an answer is none.
      if (done) throw noAnswer(provider);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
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

/** How JSON is asked for: in a form the service holds the model to, more or less strictly, or in words. */
type Form = 'strict' | 'loose' | 'words';

/** How the ways of asking differ: where the request goes, what it holds and how the answer reads. */
interface Way {
  path: string;
  body(req: AiRequest, room: number, level: ThinkingLevel | null, form: Form): object;
  read(reply: unknown): { text: string; cut?: boolean; declined?: boolean };
}

const responses: Way = {
  path: '/responses',
  body: (req, room, level, form) => ({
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
      ? {
          text: {
            format: {
              type: 'json_schema',
              name: 'result',
              schema: req.schema,
              strict: form === 'strict',
            },
          },
        }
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

/** The same on a plan, which takes fewer settings and only answers in pieces. */
const onPlan: Way = {
  ...responses,
  body(req, room, level, form) {
    const words = form === 'words' && req.schema;
    const { max_output_tokens: _, ...body } = responses.body(
      words ? { ...req, schema: undefined } : req,
      room,
      level,
      form,
    ) as Record<string, unknown>;
    return {
      ...body,
      ...(words
        ? {
            instructions: `${req.system}\n\nAnswer with one JSON object and nothing around it. It fits this JSON schema:\n${JSON.stringify(req.schema)}`,
          }
        : {}),
      stream: true,
    };
  },
};

/** Models whose plan calls turned down a form for JSON, so it isn't tried on them again while this Worker instance lives. */
const inWords = new Set<string>();

/** OpenAI's own words for "try again shortly" when it can't look up a plan. */
const PLAN_WAITS = [1_000, 3_000];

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
  const plan = provider === 'chatgpt_plan';
  const way = plan ? onPlan : provider === 'openai' ? responses : chat;
  const { model } = brain;

  async function send(
    req: AiRequest,
    level: ThinkingLevel | null,
    form: Form,
    tries = 0,
  ): Promise<ReturnType<Way['read']>> {
    const answer = await call(service, deps, way.path, {
      method: 'POST',
      body: JSON.stringify({
        model,
        ...way.body(req, roomFor(req.maxTokens ?? 4000, level), level, form),
      }),
      signal: AbortSignal.timeout(THINKING_WAIT_MS[level ?? 'medium']),
    });
    if (answer.problem === undefined) return way.read(answer.reply);
    const { status, problem } = answer;
    const code = problem.code ?? '';
    if (status === 400) {
      if (level && /reasoning|effort/i.test(about(problem)))
        throw new LevelRefused(code === 'unsupported_parameter');
      if (req.schema && /schema|format|\btext\b/i.test(about(problem))) {
        if (form === 'strict') return send(req, level, 'loose');
        if (form === 'loose' && plan) {
          inWords.add(model);
          return send(req, level, 'words');
        }
      }
    }
    if (!plan) throw refused(provider, status, code === 'insufficient_quota');
    if (code.endsWith('_unavailable') && tries < PLAN_WAITS.length) {
      await new Promise((resolve) => setTimeout(resolve, PLAN_WAITS[tries]));
      return send(req, level, form, tries + 1);
    }
    throw planRefused(status, code);
  }

  const formFor = (req: AiRequest): Form => {
    if (plan && inWords.has(model)) return 'words';
    return way !== chat && isStrict(req.schema) ? 'strict' : 'loose';
  };

  return {
    provider,
    async complete(req) {
      if (req.pdf && way === chat)
        throw new AiUnavailableError(
          'Reading a PDF needs Claude, ChatGPT or Cloudflare. Pick one in Settings, AI.',
        );
      let used: ThinkingLevel | null = null;
      // Another service may know nothing of levels, so it is only sent one that was picked.
      const wanted = req.asked || brain.thinking === null ? brain.thinking : 'low';
      const answer = await withThinking(model, wanted, (level) => {
        used = level;
        return send(req, level, formFor(req));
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
  chatgpt_plan: { id: /^gpt-\d/, from: 5 },
  gemini_paid: { id: /^gemini-\d/, from: 2.5 },
};

/** For sound, pictures, code or one profession, or a copy frozen on a date: not for running this app. */
const SPECIAL =
  /audio|realtime|transcribe|tts|image|vision|video|live|embedding|robotics|computer|search|codex|cyber|healthcare|law|rosalind|chat|latest|\d{4}/;

const version = (id: string): number => Number(/\d+(?:\.\d+)?/.exec(id)?.[0] ?? 0);

/** A model as a plan's list has it, which says more than the one for keys: best first, with the levels each takes. */
interface PlanModel {
  slug?: unknown;
  id?: unknown;
  display_name?: unknown;
  visibility?: unknown;
  supported_in_api?: unknown;
  supported_reasoning_levels?: unknown;
}

function onPlanList(list: PlanModel[]): AiModel[] {
  return list.flatMap((m) => {
    const id = m.slug ?? m.id;
    if (typeof id !== 'string' || m.visibility !== 'list' || m.supported_in_api === false)
      return [];
    const said = m.supported_reasoning_levels;
    const levels = Array.isArray(said)
      ? said.map((l: unknown) => (l as { effort?: unknown } | null)?.effort ?? l)
      : null;
    const name = aiModelName(id);
    return [
      {
        id,
        name: name === id && typeof m.display_name === 'string' ? m.display_name : name,
        thinking: levels && THINKING_LEVELS.filter((l) => levels.includes(l)),
      },
    ];
  });
}

/** The models this key or plan may use. A maker's own list is cut down to the ones that fit, newest first. */
export async function openAiModels(service: Service, deps: AiDeps): Promise<AiModel[]> {
  const answer = await call(service, deps, '/models', { signal: AbortSignal.timeout(20_000) });
  if (answer.problem !== undefined) {
    if (service.provider === 'chatgpt_plan')
      throw planRefused(answer.status, answer.problem.code ?? '');
    // Not every service has a list. Its models then go by the name you type.
    if (service.provider === 'openai_compatible' && [404, 405].includes(answer.status)) return [];
    throw refused(service.provider, answer.status, answer.problem.code === 'insufficient_quota');
  }
  if (service.provider === 'chatgpt_plan') {
    const { models, data } = answer.reply as { models?: PlanModel[]; data?: PlanModel[] };
    const list = models ?? data ?? [];
    if (list.some((m) => m.visibility !== undefined)) return onPlanList(list);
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
