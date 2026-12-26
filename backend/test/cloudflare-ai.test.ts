import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type AiChoice,
  type AiModelsResponse,
  type AiStatusResponse,
  type Settings,
} from '@manaclaude/shared';
import type { AiBinding } from '../src/env';
import { getAi } from '../src/ai/provider';
import type { AiRequest } from '../src/ai/types';
import { freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Which of Cloudflare's own models answers, and what each kind of model is sent and sends back. */

beforeEach(freshDb);

const LLAMA = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const OSS = '@cf/openai/gpt-oss-120b';
const QWEN = '@cf/qwen/qwen3.8-27b';
const GEMMA = '@cf/google/gemma-4-26b-a4b-it';
const today = '2026-12-26';

type Inputs = Record<string, any>;
type Reply = (inputs: Inputs, model: string) => unknown;

function cloudflare(reply: Reply, models?: AiBinding['models']) {
  const calls: { model: string; inputs: Inputs }[] = [];
  const AI: AiBinding = {
    async run(model, inputs) {
      calls.push({ model, inputs });
      return reply(inputs, model);
    },
    models,
  };
  return { calls, env: { ...testEnv, AI } };
}

const picking = (choice: AiChoice): Settings => ({
  ...DEFAULT_SETTINGS,
  aiProvider: 'workers_ai',
  aiChoices: { workers_ai: choice },
});

const says = (content: string | null, more: object = {}) => ({
  choices: [{ finish_reason: 'stop', message: { content }, ...more }],
});

const plain: AiRequest = { system: 'Be brief.', prompt: 'How much?', asked: true };
const schema = {
  type: 'object',
  properties: { sum: { type: 'number' } },
  required: ['sum'],
} as const satisfies AiRequest['schema'] & object;

const asking = async (choice: AiChoice, reply: Reply, req: Partial<AiRequest> = {}) => {
  const { env, calls } = cloudflare(reply);
  const ai = await getAi(env, picking(choice), { today });
  let used: unknown;
  const answer = await ai
    .complete({ ...plain, onUsed: (u) => (used = u), ...req })
    .catch((e: Error) => e.message);
  return { answer, calls, used };
};

describe('the list of models', () => {
  const list = async (models?: AiBinding['models']) => {
    const { env } = cloudflare(() => null, models);
    const { body } = await client({ today }, env).api<AiModelsResponse>(
      'GET',
      '/v1/ai/models?provider=workers_ai',
    );
    return body;
  };
  const live =
    (...names: (string | [string, string])[]): AiBinding['models'] =>
    async () =>
      names.map((n) =>
        typeof n === 'string'
          ? { name: n, properties: [{ property_id: 'context_window', value: '128000' }] }
          : { name: n[0], properties: [{ property_id: 'planned_deprecation_date', value: n[1] }] },
      );

  it('has the free ones that Cloudflare still runs, with what sets each apart', async () => {
    const got = await list(
      live(LLAMA, OSS, '@cf/moonshotai/kimi-k3', [QWEN, '2026-12-20'], [GEMMA, '2027-03-01']),
    );
    expect(got.usual).toBe(LLAMA);
    expect(got.models.map((m) => [m.id, m.name, m.thinking])).toEqual([
      [OSS, 'gpt-oss-120b', ['low', 'medium', 'high']],
      [GEMMA, 'Gemma 4 26B', []],
      [LLAMA, 'Llama 3.3 70B', []],
    ]);
    expect(got.models.every((m) => m.note)).toBe(true);
  });

  it('has all of them when Cloudflare gives no list, or one it is not in', async () => {
    const all = (await list()).models.length;
    expect(all).toBeGreaterThan(4);
    expect((await list(async () => [])).models).toHaveLength(all);
    const broken = async () => {
      throw new Error('no');
    };
    expect((await list(broken)).models).toHaveLength(all);
  });
});

describe('the picked model', () => {
  it('answers, and the status says which one it is and how hard it thinks', async () => {
    const { env } = cloudflare(() => null);
    const { api } = client({ today }, env);
    const status = async () => (await api<AiStatusResponse>('GET', '/v1/ai/status')).body;
    expect(await status()).toMatchObject({ model: LLAMA, thinking: null });
    const pick = (workers_ai: AiChoice) =>
      api('PATCH', '/v1/settings', { aiChoices: { workers_ai } });
    await pick({ model: OSS });
    expect(await status()).toMatchObject({ model: OSS, thinking: 'medium' });
    // Its next lower one: Qwen has no high.
    await pick({ model: QWEN, thinking: 'high' });
    expect(await status()).toMatchObject({ model: QWEN, thinking: 'medium' });
  });

  it('gets room to think on top of its answer, in the form it knows', async () => {
    const { answer, calls, used } = await asking({ model: OSS, thinking: 'high' }, () =>
      says('$12.'),
    );
    expect(answer).toBe('$12.');
    expect(used).toEqual({ model: OSS, thinking: 'high' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      model: OSS,
      inputs: { reasoning_effort: 'high', max_completion_tokens: 22_048 },
    });
    expect(calls[0]!.inputs).not.toHaveProperty('max_tokens');
  });

  it('thinks little, or not at all, over what nobody asked just now', async () => {
    const oss = await asking({ model: OSS, thinking: 'high' }, () => says('ok'), { asked: false });
    expect(oss.calls[0]!.inputs.reasoning_effort).toBe('low');
    const gemma = await asking({ model: GEMMA }, () => says('ok'), { asked: false });
    expect(gemma.calls[0]!.inputs.chat_template_kwargs).toEqual({ enable_thinking: false });
    const asked = await asking({ model: GEMMA }, () => says('ok'));
    expect(asked.calls[0]!.inputs.chat_template_kwargs).toEqual({ enable_thinking: true });
  });

  it('is left alone with levels when the app knows nothing about it', async () => {
    const { calls } = await asking({ model: '@cf/maker/new-9b', thinking: 'high' }, () =>
      says('ok'),
    );
    expect(calls[0]!.inputs).not.toHaveProperty('reasoning_effort');
  });

  it('leaves the photos to the model that can see', async () => {
    const image = { data: new Uint8Array([1]) as Uint8Array<ArrayBuffer>, mediaType: 'image/png' };
    const { calls } = await asking({ model: OSS }, () => ({ response: 'A receipt' }), { image });
    expect(calls[0]!.model).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect(calls[0]!.inputs.messages[1].content[1].image_url.url).toBe(
      'data:image/png;base64,AQ==',
    );
  });
});

describe('the answer', () => {
  it.each<[string, unknown]>([
    ['response', { response: '{"sum":12}' }],
    ['response, as an object', { response: { sum: 12 } }],
    ['choices', says('{"sum":12}')],
    [
      'output',
      {
        output: [
          { type: 'reasoning' },
          { type: 'message', content: [{ type: 'output_text', text: '{"sum":12}' }] },
        ],
      },
    ],
  ])('is found under %s', async (_, reply) => {
    const { answer, calls } = await asking({ model: '@cf/maker/one-9b' }, () => reply, { schema });
    expect(JSON.parse(String(answer))).toEqual({ sum: 12 });
    expect(calls).toHaveLength(1);
  });

  it('is asked for in words when a model turns the form down, and from then on', async () => {
    const model = '@cf/maker/no-form-9b';
    const reply: Reply = (inputs) => {
      if (inputs.response_format) throw new Error("5025: This model doesn't support JSON Schema.");
      return says('Here it is: {"sum":12}');
    };
    const first = await asking({ model }, reply, { schema });
    expect(first.answer).toContain('{"sum":12}');
    expect(first.calls).toHaveLength(2);
    expect(first.calls[1]!.inputs.messages[0].content).toContain('"sum"');
    expect((await asking({ model }, reply, { schema })).calls).toHaveLength(1);
  });

  it('gets a second chance from Llama too, which keeps its form for the next time', async () => {
    const reply: Reply = (inputs) => {
      if (inputs.response_format) throw new Error("JSON Mode couldn't be met");
      return { response: '{"sum":12}' };
    };
    for (let i = 0; i < 2; i += 1) {
      const { answer, calls } = await asking({}, reply, { schema });
      expect(answer).toBe('{"sum":12}');
      expect(calls.map((c) => Boolean(c.inputs.response_format))).toEqual([true, false]);
    }
  });

  it.each<[string, unknown, RegExp]>([
    ['ran out of room', says(null, { finish_reason: 'length' }), /ran out of room/],
    ['was refused', says(null, { finish_reason: 'content_filter' }), /declined/],
    ['is empty', says(''), /no text/],
  ])('that %s is said to be so', async (_, reply, words) => {
    expect((await asking({ model: OSS }, () => reply)).answer).toMatch(words);
  });
});

describe("Cloudflare's own reasons", () => {
  const because = async (message: string, model = OSS) => {
    const { answer } = await asking({ model }, () => {
      throw Object.assign(new Error(message), { name: 'AiError' });
    });
    return String(answer);
  };

  it.each([
    ['5035: Model requires Workers Paid', 'Cloudflare keeps gpt-oss-120b for its paid plan now.'],
    ['5028: This model has been deprecated', 'Cloudflare no longer runs gpt-oss-120b.'],
    ['5007: No such model', 'Cloudflare has no model called @cf/openai/gpt-oss-120b.'],
    ['3040: Capacity temporarily exceeded', 'Cloudflare has too much to do right now.'],
    [
      '3036: you have used up your daily free allocation of 10,000 neurons',
      "Cloudflare's free amount for today is used up.",
    ],
    [
      '4006: you have used up your daily free allocation of 10,000 neurons',
      "Cloudflare's free amount for today is used up.",
    ],
    ['5021: something of mine', 'Cloudflare could not answer (5021).'],
  ])('%s', async (message, words) => {
    const said = await because(message);
    expect(said).toContain(words);
    expect(said).not.toContain('of mine');
  });

  it('says nothing of what an unknown error holds', async () => {
    expect(await because('Question: How much did I spend?')).toBe(
      'Cloudflare could not answer (AiError). Try again later.',
    );
  });
});
