import { beforeEach, describe, expect, it } from 'vitest';
import {
  NOTHING_SAVED,
  type AiChoice,
  type AiModelsResponse,
  type AiProvider,
  type AiStatusResponse,
  type AiTryResponse,
  type AssistantStepResponse,
} from '@manaclaude/shared';
import anthropicMessage from './fixtures/ai/anthropic-message.json';
import openaiChat from './fixtures/ai/openai-chat.json';
import openaiResponse from './fixtures/ai/openai-response.json';
import type { Env } from '../src/env';
import { getAi, type AiRequest, type Brain } from '../src/ai/provider';
import { getSettings, updateSettings } from '../src/services/settings';
import { db, freshDb, testEnv } from './helpers';
import { client } from './worker';

/**
 * Which model answers, how hard it thinks and whose key it uses. The services
 * are played by a fake `fetch`; every key, name and answer is invented.
 */

beforeEach(freshDb);

interface Sent {
  url: string;
  method: string;
  auth: string | null;
  body: any;
}

/** Answers each request in turn; the last answer is used again for any after it. */
function service(...answers: ((sent: Sent) => Response)[]) {
  const sent: Sent[] = [];
  const fetchFake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const one: Sent = {
      url: String(input),
      method: init?.method ?? 'GET',
      auth: headers.get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    sent.push(one);
    const answer = answers[Math.min(sent.length, answers.length) - 1]!;
    return answer(one);
  }) as typeof fetch;
  return { sent, fetch: fetchFake };
}

const claudeSays = (text: string, extra: object = {}) =>
  Response.json({ ...anthropicMessage, content: [{ type: 'text', text }], ...extra });
const claudeRefuses = (status: number, message: string) =>
  Response.json({ type: 'error', error: { type: 'error', message } }, { status });
const openAiRefuses = (status: number, error: object) => Response.json({ error }, { status });

const keys: Env = {
  ...testEnv,
  CREDENTIALS_SECRET: 'invented-secret',
  ANTHROPIC_API_KEY: 'release-claude-key',
  OPENAI_API_KEY: 'release-openai-key',
  GEMINI_API_KEY: 'release-gemini-key',
  OPENAI_BASE_URL: 'https://ai.example.test/v1/',
};

let models = 0;
/** What a model turned down is remembered by its name, so each test gets a name of its own. */
const newModel = () => `made-up-model-${(models += 1)}`;

async function ask(
  provider: AiProvider,
  choice: AiChoice | undefined,
  fake: { fetch: typeof fetch },
  req: Partial<AiRequest> = {},
) {
  const settings = {
    ...(await getSettings(db)),
    aiProvider: provider,
    ...(choice ? { aiChoices: { [provider]: choice } } : {}),
  };
  const used: Brain[] = [];
  const ai = await getAi(keys, settings, fake);
  const text = await ai.complete({
    system: 'Be brief.',
    prompt: 'Hello',
    asked: true,
    onUsed: (u) => used.push(u),
    ...req,
  });
  return { text, used: used[0] };
}

const SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
};

describe('the picked model and thinking', () => {
  it('goes out with what you ask, while labelling work gets little thinking', async () => {
    const fake = service(() => claudeSays('Hi'));
    const model = newModel();
    const { used } = await ask('anthropic', { model, thinking: 'max' }, fake, { repeats: true });
    expect(used).toEqual({ model, thinking: 'max' });
    expect(fake.sent[0]!.body).toMatchObject({
      model,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'max' },
      system: [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } }],
    });
    // Its thoughts count as output, so they get room beside the answer.
    expect(fake.sent[0]!.body.max_tokens).toBeGreaterThan(30_000);

    await ask('anthropic', { model, thinking: 'max' }, fake, { asked: false });
    expect(fake.sent[1]!.body).toMatchObject({ model, output_config: { effort: 'low' } });
    expect(fake.sent[1]!.body.system[0]).not.toHaveProperty('cache_control');
  });

  it('uses the recommended model with medium thinking when nothing is picked', async () => {
    const claude = service(() => claudeSays('Hi'));
    await ask('anthropic', undefined, claude);
    expect(claude.sent[0]!.body).toMatchObject({
      model: 'claude-opus-5-6',
      output_config: { effort: 'medium' },
    });
    const chatGpt = service(() => Response.json(openaiResponse));
    await ask('openai', undefined, chatGpt);
    expect(chatGpt.sent[0]!.body).toMatchObject({
      model: 'gpt-6.2-sol',
      reasoning: { effort: 'medium' },
    });
  });

  it('steps down to the most thinking a model takes, and remembers it', async () => {
    const model = newModel();
    const tooMuch = () =>
      openAiRefuses(400, {
        message: "Unsupported value: 'max' is not supported with this model.",
        param: 'reasoning.effort',
        code: 'unsupported_value',
      });
    const fake = service(tooMuch, () => Response.json(openaiResponse));
    const first = await ask('openai', { model, thinking: 'max' }, fake);
    expect(fake.sent.map((s) => s.body.reasoning.effort)).toEqual(['max', 'xhigh']);
    expect(first.used).toEqual({ model, thinking: 'xhigh' });
    await ask('openai', { model, thinking: 'max' }, fake);
    expect(fake.sent.map((s) => s.body.reasoning.effort)).toEqual(['max', 'xhigh', 'xhigh']);
  });

  it('leaves thinking out for a model that has none', async () => {
    const model = newModel();
    const fake = service(
      () =>
        openAiRefuses(400, {
          message: "Unsupported parameter: 'reasoning.effort' is not supported with this model.",
          param: 'reasoning.effort',
          code: 'unsupported_parameter',
        }),
      () => Response.json(openaiResponse),
    );
    const { used } = await ask('openai', { model, thinking: 'high' }, fake);
    expect(fake.sent).toHaveLength(2);
    expect(fake.sent[1]!.body).not.toHaveProperty('reasoning');
    expect(used).toEqual({ model, thinking: null });
  });

  it('asks Claude again without a stand-in, or with less thinking, when the model has no such thing', async () => {
    const model = newModel();
    const fake = service(
      () => claudeRefuses(400, 'fallbacks: this model has none'),
      () => claudeRefuses(400, 'output_config.effort: xhigh is not supported by this model'),
      () => claudeSays('Hi'),
    );
    const { used } = await ask('anthropic', { model, thinking: 'xhigh' }, fake);
    expect(used).toEqual({ model, thinking: 'high' });
    expect(fake.sent.map((s) => [s.body.fallbacks, s.body.output_config.effort])).toEqual([
      ['default', 'xhigh'],
      [undefined, 'xhigh'],
      [undefined, 'high'],
    ]);
  });

  it('sends another service no level unless you picked one', async () => {
    const fake = service(() => Response.json(openaiChat));
    const model = newModel();
    await ask('openai_compatible', { model }, fake);
    expect(fake.sent[0]).toMatchObject({
      url: 'https://ai.example.test/v1/chat/completions',
      auth: 'Bearer release-openai-key',
      body: { model, messages: [{ role: 'system' }, { role: 'user', content: 'Hello' }] },
    });
    expect(fake.sent[0]!.body).not.toHaveProperty('reasoning_effort');
    await ask('openai_compatible', { model, thinking: 'high' }, fake);
    expect(fake.sent[1]!.body.reasoning_effort).toBe('high');
    await ask('gemini_paid', undefined, fake);
    expect(fake.sent[2]!.body).toMatchObject({
      model: 'gemini-flash-latest',
      reasoning_effort: 'medium',
    });
  });

  it('is a setting like any other, checked for shape', async () => {
    const { api } = client();
    const aiChoices = {
      anthropic: { model: 'claude-opus-5-6', thinking: 'max' },
      openai: { thinking: 'low' },
    };
    expect((await api('PATCH', '/v1/settings', { aiChoices })).status).toBe(200);
    expect((await api('GET', '/v1/settings')).body).toMatchObject({ aiChoices });
    for (const bad of [
      { anthropic: { thinking: 'extreme' } },
      { anthropic: { model: 'two words' } },
      { anthropic: { model: '' } },
      { someone: { model: 'x' } },
      { openai: { key: 'secret' } },
    ])
      expect((await api('PATCH', '/v1/settings', { aiChoices: bad })).status).toBe(400);
  });
});

describe('what the services answer', () => {
  it('asks ChatGPT for JSON in the strict form, and for less when it refuses that form', async () => {
    const reply = () =>
      Response.json({
        ...openaiResponse,
        output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }],
      });
    const fake = service(
      () => openAiRefuses(400, { message: 'Invalid schema', param: 'text.format.schema' }),
      reply,
    );
    const { text } = await ask('openai', { model: newModel() }, fake, { schema: SCHEMA });
    expect(text).toBe('{"ok":true}');
    expect(fake.sent.map((s) => s.body.text.format)).toMatchObject([
      { type: 'json_schema', name: 'result', schema: SCHEMA, strict: true },
      { strict: false },
    ]);
  });

  it('sends ChatGPT a PDF and a photo', async () => {
    const fake = service(() => Response.json(openaiResponse));
    const data = new Uint8Array([1, 2, 3]) as Uint8Array<ArrayBuffer>;
    await ask('openai', undefined, fake, {
      pdf: { data, fileName: 'statement.pdf' },
      image: { data, mediaType: 'image/png' },
    });
    expect(fake.sent[0]!.body.input[0].content).toEqual([
      {
        type: 'input_file',
        filename: 'statement.pdf',
        file_data: 'data:application/pdf;base64,AQID',
      },
      { type: 'input_image', detail: 'auto', image_url: 'data:image/png;base64,AQID' },
      { type: 'input_text', text: 'Hello' },
    ]);
  });

  it('gives Claude a second chance when its answer missed the form', async () => {
    const fake = service(
      () => claudeSays('{"ok":', { stop_reason: 'schema_enforcement_failed' }),
      () => claudeSays('{"ok":true}'),
    );
    const { text } = await ask('anthropic', undefined, fake, { schema: SCHEMA });
    expect(text).toBe('{"ok":true}');
  });

  it.each([
    [
      'a wrong key',
      'anthropic',
      () => claudeRefuses(401, 'private details'),
      "Claude didn't accept the key. Add it again in Settings, AI.",
    ],
    [
      'an account without credit',
      'anthropic',
      () => claudeRefuses(400, 'Your credit balance is too low. private details'),
      'Claude says the account behind this key has no credit left. Add some there, then try again.',
    ],
    [
      'an account without credit',
      'openai',
      () => openAiRefuses(429, { message: 'private details', code: 'insufficient_quota' }),
      'ChatGPT says the account behind this key has no credit left. Add some there, then try again.',
    ],
    [
      'a model that is gone',
      'openai',
      () => openAiRefuses(404, { message: 'private details' }),
      "ChatGPT doesn't offer the picked model to this key. Pick another in Settings, AI.",
    ],
    [
      'a refusal',
      'anthropic',
      () => claudeSays('', { stop_reason: 'refusal' }),
      'Claude declined this request.',
    ],
    [
      'a thought that took all the room',
      'openai',
      () =>
        Response.json({
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
          output: [{ type: 'reasoning', summary: [] }],
        }),
      'ChatGPT ran out of room before it finished. Less thinking in Settings, AI, helps.',
    ],
  ] as const)('says what to do about %s (%s)', async (_what, provider, answer, message) => {
    await updateSettings(db, { aiProvider: provider });
    const { api } = client(service(answer), keys);
    const res = await api('POST', '/v1/ai/ask', { question: 'What did I spend?' });
    expect(res).toMatchObject({ status: 503, body: { error: 'ai_unavailable', message } });
  });
});

describe('keys saved in the app', () => {
  const KEY = 'sk-invented-0123456789';
  const list = () => Response.json({ data: [{ id: 'gpt-6.2-sol', created: 1 }] });
  const none: Env = { ...testEnv, CREDENTIALS_SECRET: 'invented-secret' };

  it('is tried first, kept encrypted, used from then on and never sent back', async () => {
    const fake = service(list, () => Response.json(openaiResponse));
    const { api, raw } = client(fake, none);
    const before = await api<AiStatusResponse>('GET', '/v1/ai/status');
    expect(before.body.configured.openai).toBe(false);
    const saved = await api<AiStatusResponse>('PUT', '/v1/ai/keys/openai', { key: ` ${KEY}\n` });
    expect(saved).toMatchObject({
      status: 200,
      body: { configured: { openai: true }, keys: { openai: 'app' } },
    });
    expect(fake.sent[0]).toMatchObject({
      url: 'https://api.openai.com/v1/models',
      auth: `Bearer ${KEY}`,
    });

    await updateSettings(db, { aiProvider: 'openai' });
    const res = await api('POST', '/v1/ai/ask', { question: 'What did I spend?' });
    expect(res.status).toBe(200);
    expect(fake.sent[1]!.auth).toBe(`Bearer ${KEY}`);

    const row = await db.prepare('SELECT * FROM connection_credentials').first();
    expect(JSON.stringify(row)).not.toContain(KEY);
    for (const path of ['/v1/settings', '/v1/ai/status', '/v1/dataset', '/v1/status']) {
      const page = await raw(path, { headers: { authorization: 'Bearer test-app-token' } });
      expect(await page.text()).not.toContain(KEY);
    }
  });

  it("isn't kept when the service turns it down, and nothing repeats it", async () => {
    const { api } = client(
      service(() => openAiRefuses(401, { message: `Incorrect API key: ${KEY}` })),
      none,
    );
    const res = await api('PUT', '/v1/ai/keys/openai', { key: KEY });
    expect(res).toMatchObject({ status: 503, body: { error: 'ai_unavailable' } });
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    expect(await db.prepare('SELECT count(*) AS n FROM connection_credentials').first('n')).toBe(0);
    for (const key of ['abc12', 'two words here', 'x'.repeat(401)]) {
      const bad = await api('PUT', '/v1/ai/keys/openai', { key });
      expect(bad.status).toBe(400);
      expect(JSON.stringify(bad.body)).not.toContain(key);
    }
    expect((await api('PUT', '/v1/ai/keys/workers_ai', { key: KEY })).status).toBe(400);
  });

  it("stands in for the release's key until it is removed", async () => {
    const fake = service(list);
    const { api } = client(fake, keys);
    await api('PUT', '/v1/ai/keys/openai', { key: KEY });
    await api('GET', '/v1/ai/models?provider=openai');
    const after = await api<AiStatusResponse>('DELETE', '/v1/ai/keys/openai');
    expect(after.body.keys).toMatchObject({ openai: 'backend' });
    await api('GET', '/v1/ai/models?provider=openai');
    expect(fake.sent.map((s) => s.auth)).toEqual([
      `Bearer ${KEY}`,
      `Bearer ${KEY}`,
      'Bearer release-openai-key',
    ]);
  });

  it('takes the address of another service with it', async () => {
    const fake = service(() => new Response('', { status: 404 }));
    const { api } = client(fake, none);
    const put = (body: object) => api('PUT', '/v1/ai/keys/openai_compatible', body);
    expect((await put({ key: KEY })).status).toBe(400);
    expect((await put({ key: KEY, address: 'http://ai.example.test' })).status).toBe(400);
    // It has no list of models, which is no reason to turn it away.
    const saved = await put({ key: KEY, address: 'https://ai.example.test/v1/' });
    expect(saved.body).toMatchObject({ keys: { openai_compatible: 'app' } });
    expect(fake.sent[0]!.url).toBe('https://ai.example.test/v1/models');
    const models = await api<AiModelsResponse>('GET', '/v1/ai/models?provider=openai_compatible');
    expect(models.body.models).toEqual([]);
  });

  it('says so when it can no longer be read', async () => {
    await client(service(list), none).api('PUT', '/v1/ai/keys/openai', { key: KEY });
    const other = client(service(list), { ...none, CREDENTIALS_SECRET: 'another secret' });
    const res = await other.api('GET', '/v1/ai/models?provider=openai');
    expect(res).toMatchObject({
      status: 503,
      body: { message: 'The saved AI key can no longer be read. Add it again in Settings, AI.' },
    });
  });
});

describe('the models to pick from', () => {
  const yes = { supported: true };
  const no = { supported: false };
  const levels = (...on: string[]) =>
    Object.fromEntries(
      ['low', 'medium', 'high', 'xhigh', 'max'].map((l) => [l, on.includes(l) ? yes : no]),
    );

  it("come from Anthropic with each one's own levels", async () => {
    const model = (id: string, display_name: string, extra: object = {}) => ({
      type: 'model',
      id,
      display_name,
      created_at: '2026-11-01T00:00:00Z',
      lifecycle: 'active',
      capabilities: {
        structured_outputs: yes,
        effort: { ...yes, ...levels('low', 'medium', 'high', 'xhigh', 'max') },
      },
      ...extra,
    });
    const fake = service(() =>
      Response.json({
        data: [
          model('claude-opus-5-6', 'Claude Opus 5.6'),
          model('claude-older', 'Claude Older', {
            capabilities: {
              structured_outputs: yes,
              effort: { ...yes, ...levels('low', 'medium', 'high'), xhigh: null },
            },
          }),
          model('claude-gone', 'Claude Gone', { lifecycle: 'retired' }),
          model('claude-plain', 'Claude Plain', {
            capabilities: { structured_outputs: yes, effort: { ...no, ...levels() } },
          }),
          model('claude-loose', 'Claude Loose', {
            capabilities: { structured_outputs: no, effort: { ...yes, ...levels('low') } },
          }),
          model('claude-new', 'Claude New', { capabilities: null }),
        ],
        has_more: false,
        first_id: null,
        last_id: null,
      }),
    );
    const res = await client(fake, keys).api('GET', '/v1/ai/models?provider=anthropic');
    expect(res.body).toEqual({
      provider: 'anthropic',
      usual: 'claude-opus-5-6',
      models: [
        {
          id: 'claude-opus-5-6',
          name: 'Claude Opus 5.6',
          thinking: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
        { id: 'claude-older', name: 'Claude Older', thinking: ['low', 'medium', 'high'] },
        { id: 'claude-new', name: 'Claude New', thinking: null },
      ],
    });
  });

  it("leave out what OpenAI's list has for other uses, newest first", async () => {
    const ids = [
      'gpt-4.1',
      'gpt-5.5',
      'gpt-5.5-2026-04-23',
      'gpt-6-astra-healthcare',
      'gpt-6.3-astra-law',
      'gpt-6.2-sol',
      'gpt-6.3-astra',
      'gpt-5.4-mini',
      'gpt-5-chat-latest',
      'gpt-audio-mini',
      'text-embedding-3-large',
      'o3',
    ];
    const fake = service(() =>
      Response.json({ data: ids.map((id, i) => ({ id, created: i, owned_by: 'openai' })) }),
    );
    const res = await client(fake, keys).api<AiModelsResponse>(
      'GET',
      '/v1/ai/models?provider=openai',
    );
    expect(res.body.models.map((m) => [m.id, m.name])).toEqual([
      ['gpt-6.3-astra', 'GPT-6.3 Astra'],
      ['gpt-6.2-sol', 'GPT-6.2 Sol'],
      ['gpt-5.5', 'GPT-5.5'],
      ['gpt-5.4-mini', 'GPT-5.4 mini'],
    ]);
    expect(res.body.models[0]!.thinking).toBeNull();
  });

  it('come from Gemini and from another service too', async () => {
    const gemini = service(() =>
      Response.json({
        data: [
          { id: 'models/gemini-2.0-flash' },
          { id: 'models/gemini-3.1-pro-preview' },
          { id: 'models/gemini-3.6-flash' },
          { id: 'models/gemini-3.6-flash-image' },
          { id: 'models/gemini-embedding-001' },
        ],
      }),
    );
    const paid = await client(gemini, keys).api<AiModelsResponse>(
      'GET',
      '/v1/ai/models?provider=gemini_paid',
    );
    expect(paid.body.models.map((m) => m.id)).toEqual([
      'gemini-3.6-flash',
      'gemini-3.1-pro-preview',
    ]);
    const other = service(() => Response.json({ data: [{ id: 'b/two' }, { id: 'a/one' }] }));
    const any = await client(other, keys).api<AiModelsResponse>(
      'GET',
      '/v1/ai/models?provider=openai_compatible',
    );
    expect(any.body.models.map((m) => m.id)).toEqual(['a/one', 'b/two']);
    expect((await client().api('GET', '/v1/ai/models?provider=someone')).status).toBe(400);
    expect((await client().api('GET', '/v1/ai/models?provider=workers_ai')).body).toEqual({
      provider: 'workers_ai',
      usual: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      models: [],
    });
  });
});

describe('trying the picked model', () => {
  type Said = Partial<AssistantStepResponse> | string;
  /** The page or the question that was sent. */
  const textOf = (body: any): string => body.messages[0].content[0].text;
  const press = (on: number): Said => ({ steps: [{ do: 'tap', on, text: null }] });
  const type = (text: string): Said => ({ steps: [{ do: 'type', on: 2, text }] });
  /** Gives these answers to the practice page, the last one from then on, and this one to the question. */
  const saying = (looks: Said[], answer = 'You spent $412.35.') => {
    const left = [...looks];
    return ({ body }: Sent) => {
      if (/^Question: /m.test(textOf(body))) return claudeSays(answer);
      const next = left.length > 1 ? left.shift()! : left[0]!;
      return claudeSays(
        typeof next === 'string'
          ? next
          : JSON.stringify({ status: 'working', say: 'On it', choices: [], steps: [], ...next }),
      );
    };
  };

  it('gives it a page with one right answer, whatever is saved in Settings', async () => {
    const tries = (body: object, on: number) => {
      const fake = service(saying([press(on)]));
      return { fake, res: client(fake, keys).api<AiTryResponse>('POST', '/v1/ai/try', body) };
    };
    const pick = { provider: 'anthropic', model: 'claude-opus-5-6', thinking: 'max' };
    const good = tries(pick, 5);
    const { body } = await good.res;
    expect(body).toMatchObject({
      model: 'claude-opus-5-6',
      thinking: 'max',
      passed: true,
      answers: true,
      did: null,
    });
    expect(body.seconds).toBeGreaterThanOrEqual(0);
    // A question and the page, at the same time.
    expect(good.fake.sent.map(({ body }) => textOf(body).split('\n')[0]).sort()).toEqual([
      'Question: How much did I spend on groceries in December?',
      'Request: Set the groceries budget to 450',
    ]);
    expect((await tries(pick, 4).res).body).toMatchObject({
      passed: false,
      did: 'pressed "Remove budget"',
    });
    expect((await tries({ provider: 'someone' }, 5).res).status).toBe(400);
    // Off is off, for a try-out as well.
    await updateSettings(db, { aiEnabled: false });
    const off = tries(pick, 5);
    expect((await off.res).status).toBe(409);
    expect(off.fake.sent).toEqual([]);
  });

  const tryWith = async (looks: Said[], answer?: string) => {
    const fake = service(saying(looks, answer));
    const { body } = await client(fake, keys).api<AiTryResponse>('POST', '/v1/ai/try', {
      provider: 'anthropic',
      model: 'claude-opus-5-6',
    });
    const pages = fake.sent.map((s) => textOf(s.body)).filter((t) => t.includes('<page>'));
    return { body, pages };
  };

  it('gives it a second look, as the app does', async () => {
    const said = await tryWith([{ status: 'done', say: 'The budget is 450 now.' }, press(5)]);
    expect(said.body).toMatchObject({ passed: true, did: null });
    expect(said.pages).toHaveLength(2);
    expect(said.pages[1]).toContain(NOTHING_SAVED);
    // Typing it again and saving in one go: the app has it read the form once more before it saves.
    const again = await tryWith([
      {
        steps: [
          { do: 'type', on: 2, text: '450' },
          { do: 'tap', on: 5, text: null },
        ],
      },
      press(5),
    ]);
    expect(again.body.passed).toBe(true);
    expect(again.pages[1]).toContain('Not pressed yet: "Save" saves');
  });

  it.each<[string, Said, string]>([
    ['said so', { status: 'done', say: 'Done.' }, 'said it was done, with nothing saved'],
    ['asked', { status: 'ask', say: 'Which month?' }, 'asked "Which month?"'],
    ['gave up', { status: 'stuck', say: 'No idea.' }, 'gave up: "No idea."'],
    ['closed it', press(1), 'pressed "Close"'],
    ['typed the same', type('450'), 'typed 450 again, which was there already'],
    ['typed another', type('45'), 'typed "45" into "Monthly budget"'],
    ['made one up', press(9), "chose [9], which isn't on the page"],
    ['left', { steps: [{ do: 'back', on: null, text: null }] }, 'closed the form'],
    ['rambled', 'I would press Save.', "gave answers that can't be used"],
  ])('says what it did in place of pressing the button: %s', async (_, look, did) => {
    expect((await tryWith([look])).body).toMatchObject({ passed: false, did, answers: true });
  });

  it('says when it gets a plain question wrong', async () => {
    const { body } = await tryWith([press(5)], 'You spent $96.00.');
    expect(body).toMatchObject({ passed: true, answers: false });
  });

  it('shows in the status which model answers now', async () => {
    await updateSettings(db, {
      aiProvider: 'openai',
      aiChoices: { openai: { model: 'gpt-6.3-astra' } },
    });
    const res = await client({}, keys).api('GET', '/v1/ai/status');
    expect(res.body).toMatchObject({
      provider: 'openai',
      model: 'gpt-6.3-astra',
      thinking: 'medium',
      keys: { anthropic: 'backend', openai: 'backend' },
    });
  });
});
