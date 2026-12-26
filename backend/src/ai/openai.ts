import {
  THINKING_LEVELS,
  THINKING_WAIT_MS,
  aiModelName,
  type AiModel,
  type AiProvider,
  type ThinkingLevel,
} from '@manaclaude/shared';
import { toBase64 } from './base64';
import { isJsonObject } from './json';
import { problemIn, readAnswer, type Answer, type Item } from './pieces';
import { LevelRefused, roomFor, withThinking } from './thinking';
import { declined, noText, onTheWay, planRefused, ranOut, refused, type Problem } from './trouble';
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

const about = (p: Problem): string => `${p.param ?? ''} ${p.message ?? ''}`;

async function call(
  service: Service,
  deps: AiDeps,
  path: string,
  init: RequestInit,
  wait: number,
): Promise<Answer> {
  const signal = AbortSignal.timeout(wait);
  const send = (key: string) =>
    (deps.fetch ?? fetch)(`${service.url}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...init.headers,
        authorization: `Bearer ${key}`,
      },
      signal,
    });
  try {
    let res = await send(service.key);
    if (res.status === 401 && service.renew) res = await send(await service.renew());
    if (!res.ok) return { status: res.status, problem: await problemIn(res) };
    return await readAnswer(res, service.provider);
  } catch (e) {
    throw onTheWay(service.provider, e, wait);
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
  headers?: Record<string, string>;
  body(req: AiRequest, room: number, level: ThinkingLevel | null, form: Form): object;
  read(reply: unknown): Said;
}

export interface Said {
  /** What it wrote, message by message. */
  texts: string[];
  /** What it sent, such as a thought, to say when there is no text among it. */
  made?: (string | undefined)[];
  cut?: boolean;
  declined?: boolean;
}

const textsOf = (items: Item[]): string[] =>
  items
    .map((i) =>
      (i.content ?? []).map((p) => (p.type === 'output_text' ? (p.text ?? '') : '')).join(''),
    )
    .filter(Boolean);

/** The answer in the form of OpenAI's Responses. */
export function readOutput(reply: unknown): Said {
  const r = reply as { incomplete_details?: { reason?: string } | null; output?: Item[] };
  const output = r.output ?? [];
  // What it says on the way to the answer isn't the answer.
  const answer = textsOf(output.filter((i) => i.phase !== 'commentary'));
  return {
    texts: answer.length ? answer : textsOf(output),
    made: output.map((i) => i.type),
    cut: r.incomplete_details?.reason === 'max_output_tokens',
    declined:
      r.incomplete_details?.reason === 'content_filter' ||
      output.some((i) => i.content?.some((p) => p.type === 'refusal')),
  };
}

/** The same request, with the form of the answer told in words and not as a setting. */
export const inWordsOf = (req: AiRequest): AiRequest => ({
  ...req,
  schema: undefined,
  system: `${req.system}\n\nAnswer with one JSON object and nothing around it. It fits this JSON schema:\n${JSON.stringify(req.schema)}`,
});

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
  read: readOutput,
};

/** The same on a plan, which takes fewer settings and only answers in pieces. */
const onPlan: Way = {
  ...responses,
  headers: { accept: 'text/event-stream' },
  body(req, room, level, form) {
    const { max_output_tokens: _, ...body } = responses.body(
      form === 'words' && req.schema ? inWordsOf(req) : req,
      room,
      level,
      form,
    ) as Record<string, unknown>;
    return { ...body, stream: true };
  },
};

/** Models whose plan calls turned down or passed over a form for JSON, so it isn't tried on them again while this Worker instance lives. */
const inWords = new Set<string>();

/** OpenAI's own words for "try again shortly" when it can't look up a plan. */
const PLAN_WAITS = [1_000, 3_000];

/** What is asked, with its picture. */
export const asChatParts = (req: AiRequest) =>
  req.image
    ? [
        { type: 'text', text: req.prompt },
        { type: 'image_url', image_url: { url: imageUrl(req.image) } },
      ]
    : req.prompt;

/** The answer in the form of OpenAI's Chat Completions, which most services took over. */
export function readChat(reply: unknown): Said {
  const choice = (
    reply as {
      choices?: { finish_reason?: string; message?: { content?: string; refusal?: string } }[];
    }
  ).choices?.[0];
  return {
    texts: choice?.message?.content ? [choice.message.content] : [],
    cut: choice?.finish_reason === 'length',
    declined: choice?.finish_reason === 'content_filter' || Boolean(choice?.message?.refusal),
  };
}

const chat: Way = {
  path: '/chat/completions',
  body: (req, room, level) => ({
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: asChatParts(req) },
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
  read: readChat,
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
  ): Promise<Said> {
    const body = way.body(req, roomFor(req.maxTokens ?? 4000, level), level, form);
    const answer = await call(
      service,
      deps,
      way.path,
      { method: 'POST', headers: way.headers, body: JSON.stringify({ model, ...body }) },
      THINKING_WAIT_MS[level ?? 'medium'],
    );
    if (answer.problem === undefined) return way.read(answer.reply);
    const { status, problem } = answer;
    const code = problem.code ?? '';
    if (status === 400) {
      if (level && /reasoning|effort/i.test(about(problem)))
        throw new LevelRefused(code === 'unsupported_parameter');
      if (req.schema && /schema|structured|format|\btext\b/i.test(about(problem))) {
        if (form === 'strict') return send(req, level, 'loose');
        if (form === 'loose' && plan) {
          inWords.add(model);
          return send(req, level, 'words');
        }
      }
    }
    if (!plan) throw refused(provider, status, problem);
    if (code.endsWith('_unavailable') && tries < PLAN_WAITS.length) {
      await new Promise((resolve) => setTimeout(resolve, PLAN_WAITS[tries]));
      return send(req, level, form, tries + 1);
    }
    throw planRefused(status, problem);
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
      const get = async () => {
        const said = await withThinking(model, wanted, (level) => {
          used = level;
          return send(req, level, formFor(req));
        });
        if (said.declined) throw declined(provider);
        // With a schema, the answer is the last thing it wrote that is JSON.
        const text = req.schema
          ? (said.texts.findLast(isJsonObject) ?? said.texts.at(-1))
          : said.texts.join('\n\n');
        if (said.cut && (req.schema || !text)) throw ranOut(provider);
        if (!text) throw noText(provider, ...(said.made ?? []));
        return text;
      };
      let text = await get();
      if (plan && req.schema && !inWords.has(model) && !isJsonObject(text)) {
        // It took the form and passed over it. Asked in words it may still do it.
        inWords.add(model);
        text = await get();
      }
      req.onUsed?.({ model, thinking: used });
      return text;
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
  const answer = await call(service, deps, '/models', {}, 20_000);
  if (answer.problem !== undefined) {
    if (service.provider === 'chatgpt_plan') throw planRefused(answer.status, answer.problem);
    // Not every service has a list. Its models then go by the name you type.
    if (service.provider === 'openai_compatible' && [404, 405].includes(answer.status)) return [];
    throw refused(service.provider, answer.status, answer.problem);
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
