import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AiModelsResponse,
  AiPlanEndResponse,
  AiPlanStartResponse,
  AiStatusResponse,
} from '@manaclaude/shared';
import type { Env } from '../src/env';
import { getAi, type AiDeps, type AiRequest, type Brain } from '../src/ai/provider';
import { runNightlyStep } from '../src/nightly';
import { getSettings, updateSettings } from '../src/services/settings';
import { db, freshDb, testEnv } from './helpers';
import { client } from './worker';

/**
 * A ChatGPT plan linked in place of a key. OpenAI is played by a fake `fetch`
 * that keeps to its rules: codes and renewals work once, and a renewal that is
 * used twice ends the link. Every name, address and token is invented.
 */

beforeEach(freshDb);

const env: Env = { ...testEnv, CREDENTIALS_SECRET: 'invented-secret' };
const EMAIL = 'made.up@example.test';
const RETURNS_TO = 'http://127.0.0.1:1455/auth/callback';

/** Pieces of a streamed answer, as OpenAI wraps them. */
const piece = (event: { type: string; [k: string]: unknown }) =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
const said = (text: string, more: object = {}) => ({
  type: 'message',
  content: [{ type: 'output_text', text }],
  ...more,
});
const LABEL = { 'content-type': 'text/event-stream; charset=utf-8' };

function sent(all: string, headers: Record<string, string> = LABEL) {
  const bytes = new TextEncoder().encode(all);
  // Cut at odd places: neither a line nor a letter has to end where a part does.
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 37) c.enqueue(bytes.slice(i, i + 37));
      c.close();
    },
  });
  return new Response(body, { headers });
}
const streamed = (...events: Parameters<typeof piece>[0][]) => sent(events.map(piece).join(''));

const answers = (text: string) =>
  streamed(
    { type: 'response.created', response: { output: [] } },
    { type: 'response.output_text.delta', delta: text },
    { type: 'response.output_item.done', item: said(text) },
    { type: 'response.completed', response: { output: [said(text)] } },
  );
const refuses = (status: number, code: string, param?: string) =>
  Response.json({ error: { code, message: `made up: ${param ?? code}`, param } }, { status });

interface Asked {
  body: any;
  token: string | undefined;
}

const LISTED = [
  { slug: 'gpt-6.3-astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
  {
    slug: 'gpt-6.2-sol',
    display_name: 'GPT-6.2-Sol',
    visibility: 'list',
    supported_reasoning_levels: [{ effort: 'none' }, { effort: 'low' }, { effort: 'medium' }],
  },
  { slug: 'made-up-hidden', visibility: 'hide' },
  { slug: 'made-up-elsewhere', visibility: 'list', supported_in_api: false },
];

/** OpenAI for one person: its sign-in page, its token service and its answers. */
class FakeOpenAi {
  now = new Date('2026-03-02T10:00:00Z');
  asked: Asked[] = [];
  renewals = 0;
  revoked: string[] = [];
  models: object[] = LISTED;
  allowed = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
  /** What it does with the next requests, in turn, in place of the usual. */
  next: ((path: string) => Response | null)[] = [];
  answer: (asked: Asked) => Response = () => answers('{"ok":true}');
  /** Held back until this settles, to see two at once. */
  slow: Promise<unknown> = Promise.resolve();
  private codes = new Map<string, { challenge: string; nonce: string; clientId: string }>();
  private refresh: string | null = null;
  private used = new Set<string>();
  private count = 0;

  /** The owner signs in and allows it. Gives the address the browser ends on. */
  allow(url: string): string {
    const q = new URL(url).searchParams;
    const code = `code-${(this.count += 1)}`;
    // An app it doesn't know yet gets an id of its own, and is told so only then.
    const known = q.get('client_id')!;
    const isNew = known === 'dynamic_agent_client';
    const clientId = isNew ? `made-up-client-${this.count}` : known;
    this.codes.set(code, {
      challenge: q.get('code_challenge')!,
      nonce: q.get('nonce')!,
      clientId,
    });
    const back = new URLSearchParams({ code, state: q.get('state')! });
    if (isNew) back.set('client_id', clientId);
    return `${q.get('redirect_uri')}?${back.toString()}`;
  }

  private tokens(clientId: string, nonce?: string) {
    const n = (this.count += 1);
    this.refresh = `refresh-${n}`;
    const claims = { aud: clientId, nonce, email: EMAIL };
    return Response.json({
      access_token: `access-${n}`,
      refresh_token: this.refresh,
      expires_in: 3600,
      scope: this.allowed,
      id_token: `x.${btoa(JSON.stringify(claims))}.x`,
    });
  }

  private async token(form: URLSearchParams): Promise<Response> {
    if (form.get('grant_type') === 'authorization_code') {
      const code = this.codes.get(form.get('code')!);
      this.codes.delete(form.get('code')!);
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(form.get('code_verifier')!),
      );
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      if (
        code?.challenge !== challenge ||
        code.clientId !== form.get('client_id') ||
        form.get('redirect_uri')?.endsWith('/auth/callback') !== true ||
        form.get('resource') !== 'https://api.openai.com/v1'
      )
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return this.tokens(code.clientId, code.nonce);
    }
    this.renewals += 1;
    const sent = form.get('refresh_token')!;
    if (this.used.has(sent)) {
      this.refresh = null;
      return Response.json({ error: { code: 'refresh_token_reused' } }, { status: 401 });
    }
    if (sent !== this.refresh) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    this.used.add(sent);
    return this.tokens(form.get('client_id')!);
  }

  fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    await this.slow;
    const planned = this.next.shift()?.(url.pathname);
    if (planned) return planned;
    if (url.origin === 'https://auth.openai.com') {
      const form = new URLSearchParams(String(init?.body));
      if (url.pathname === '/api/accounts/oauth/token') return this.token(form);
      if (url.pathname === '/api/accounts/oauth/revoke') {
        this.revoked.push(form.get('token')!);
        return new Response(null, { status: 200 });
      }
    }
    const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '');
    if (url.href === 'https://api.openai.com/v1/models')
      return Response.json({ models: this.models });
    if (url.href === 'https://api.openai.com/v1/responses') {
      const asked = { body: JSON.parse(String(init?.body)), token };
      this.asked.push(asked);
      return this.answer(asked);
    }
    throw new Error(`Nothing here plays ${url.href}`);
  }) as typeof fetch;

  get deps(): AiDeps {
    return { fetch: this.fetch, now: () => this.now };
  }
  later(ms: number) {
    this.now = new Date(this.now.getTime() + ms);
  }
}

const HOUR = 3600_000;

const api = (openAi: FakeOpenAi) => client(openAi.deps, env).api;

async function linked(openAi = new FakeOpenAi()) {
  const { body } = await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start');
  const done = await api(openAi)<AiStatusResponse>('POST', '/v1/ai/plan/finish', {
    address: openAi.allow(body.url),
  });
  expect(done.status).toBe(200);
  return { openAi, status: done.body };
}

async function ask(openAi: FakeOpenAi, model?: string, req: Partial<AiRequest> = {}) {
  const settings = {
    ...(await getSettings(db)),
    aiProvider: 'chatgpt_plan' as const,
    ...(model ? { aiChoices: { chatgpt_plan: { model } } } : {}),
  };
  const used: Brain[] = [];
  const ai = await getAi(env, settings, openAi.deps);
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

let made = 0;
/** What a model turned down is remembered by its name. */
const newModel = () => `made-up-plan-model-${(made += 1)}`;

describe('linking a ChatGPT plan', () => {
  it("opens OpenAI's page and keeps what comes back, encrypted and on the backend only", async () => {
    const openAi = new FakeOpenAi();
    const started = await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start');
    expect(started.body.returnsTo).toBe(RETURNS_TO);
    const url = new URL(started.body.url);
    expect(url.origin + url.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'dynamic_agent_client',
      agent_name_hint: 'Passbook',
      ext_agent_host_id: expect.stringMatching(/^urn:uuid:[0-9a-f-]{36}$/),
      response_type: 'code',
      redirect_uri: RETURNS_TO,
      resource: 'https://api.openai.com/v1',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct');

    const done = await api(openAi)<AiStatusResponse>('POST', '/v1/ai/plan/finish', {
      address: `  ${openAi.allow(started.body.url)}\n`,
    });
    expect(done.body).toMatchObject({
      configured: { chatgpt_plan: true, openai: false },
      keys: { chatgpt_plan: 'app' },
      plan: { account: EMAIL, linkedAt: '2026-03-02T10:00:00.000Z', ended: false },
    });
    expect(JSON.stringify(done.body)).not.toMatch(/access-|refresh-|made-up-client/);
    const rows = await db.prepare('SELECT * FROM connection_credentials').all();
    expect(JSON.stringify(rows.results)).not.toMatch(/access-|refresh-|made\.up/);

    // OpenAI knows this installation by the same made-up id the next time.
    const again = await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start', {
      port: 40_123,
    });
    const second = new URL(again.body.url).searchParams;
    expect(second.get('ext_agent_host_id')).toBe(url.searchParams.get('ext_agent_host_id'));
    expect(second.get('state')).not.toBe(url.searchParams.get('state'));
    expect(second.get('redirect_uri')).toBe('http://127.0.0.1:40123/auth/callback');
  });

  it('takes an address without the "http://" that browsers leave out', async () => {
    const openAi = new FakeOpenAi();
    const { body } = await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start');
    const done = await api(openAi)<AiStatusResponse>('POST', '/v1/ai/plan/finish', {
      address: openAi.allow(body.url).replace('http://', ''),
    });
    expect(done.body.plan?.ended).toBe(false);
  });

  it('says what was wrong with the address, and lets another be tried', async () => {
    const openAi = new FakeOpenAi();
    const finish = (address: string) =>
      api(openAi)<{ error: string; message: string }>('POST', '/v1/ai/plan/finish', { address });
    expect((await finish(`${RETURNS_TO}?code=1`)).body.error).toBe('plan_not_started');

    const { body } = await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start');
    for (const address of ['', 'https://chatgpt.com/', `${RETURNS_TO}er?code=1&state=1`])
      expect(await finish(address)).toMatchObject({ status: 400, body: { error: 'plan_address' } });
    expect((await finish(`${RETURNS_TO}?code=1&state=other&client_id=1`)).body.error).toBe(
      'plan_other',
    );
    expect((await finish(openAi.allow(body.url))).status).toBe(200);
    // Each address works once.
    expect((await finish(openAi.allow(body.url))).body.error).toBe('plan_not_started');
  });

  it('gives up on a sign-in after a quarter of an hour', async () => {
    const openAi = new FakeOpenAi();
    const { body } = await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start');
    const address = openAi.allow(body.url);
    openAi.later(16 * 60_000);
    const late = await api(openAi)<{ error: string }>('POST', '/v1/ai/plan/finish', { address });
    expect(late.body.error).toBe('plan_too_late');
  });

  it('links nothing when it was not allowed, or the account has no plan for it', async () => {
    const openAi = new FakeOpenAi();
    const start = async () =>
      (await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start')).body.url;
    const finish = (address: string) =>
      api(openAi)<{ error: string; message: string }>('POST', '/v1/ai/plan/finish', { address });

    const state = new URL(await start()).searchParams.get('state')!;
    const no = await finish(`${RETURNS_TO}?error=access_denied&state=${state}`);
    expect(no.body.message).toBe("You didn't allow it on ChatGPT's page, so nothing was linked.");

    openAi.allowed = 'openid profile email offline_access resource.invoke';
    const withoutPlan = await finish(openAi.allow(await start()));
    expect(withoutPlan.body.error).toBe('plan_not_allowed');

    openAi.allowed += ' chatgpt.tokens.use.direct';
    openAi.next = [() => null, () => refuses(403, 'subscription_sharing_user_not_eligible')];
    const free = await finish(openAi.allow(await start()));
    expect(free).toMatchObject({ status: 503, body: { error: 'ai_unavailable' } });
    expect(free.body.message).toContain('Plus and Pro');

    const { body } = await api(openAi)<AiStatusResponse>('GET', '/v1/ai/status');
    expect(body.plan).toBeNull();
    expect(body.configured.chatgpt_plan).toBe(false);
  });

  it('replaces the link before it, and tells OpenAI that one is over', async () => {
    const { openAi } = await linked();
    await linked(openAi);
    expect(openAi.revoked).toEqual(['refresh-2']);
  });

  it("keeps its one place in ChatGPT's settings, and starts afresh when that doesn't work", async () => {
    const { openAi } = await linked();
    const start = async () =>
      (await api(openAi)<AiPlanStartResponse>('POST', '/v1/ai/plan/start')).body.url;
    const name = (url: string) => new URL(url).searchParams.get('client_id');
    const again = await start();
    expect(name(again)).toBe('made-up-client-1');
    expect(new URL(again).searchParams.has('agent_name_hint')).toBe(false);

    // Nobody came back from that page: it may not know the id any more.
    const afresh = await start();
    expect(name(afresh)).toBe('dynamic_agent_client');
    await api(openAi)('POST', '/v1/ai/plan/finish', { address: openAi.allow(afresh) });
    expect(name(await start())).toMatch(/^made-up-client-(?!1$)/);

    // After unlinking, the next one may be for another account.
    await linked(openAi);
    await api(openAi)('DELETE', '/v1/ai/plan');
    expect(name(await start())).toBe('dynamic_agent_client');
  });

  it('is forgotten when unlinked, whether or not OpenAI can be told', async () => {
    const { openAi } = await linked();
    const bye = await api(openAi)<AiPlanEndResponse>('DELETE', '/v1/ai/plan');
    expect(bye.body).toMatchObject({ told: true, status: { plan: null } });
    expect(openAi.revoked).toEqual(['refresh-2']);
    await expect(ask(openAi)).rejects.toThrow("isn't linked");

    await linked(openAi);
    openAi.next = [() => new Response('down', { status: 503 })];
    const alone = await api(openAi)<AiPlanEndResponse>('DELETE', '/v1/ai/plan');
    expect(alone.body).toMatchObject({ told: false, status: { plan: null } });
  });
});

describe('asking on a plan', () => {
  it('sends only what a plan takes, and puts the pieces of the answer together', async () => {
    const { openAi } = await linked();
    openAi.answer = () => answers('Naïve café, 12 €');
    const { text, used } = await ask(openAi);
    expect(text).toBe('Naïve café, 12 €');
    expect(used).toEqual({ model: 'gpt-6.2-sol', thinking: 'medium' });
    const { body, token } = openAi.asked[0]!;
    expect(token).toBe('access-2');
    expect(body).toMatchObject({
      model: 'gpt-6.2-sol',
      store: false,
      stream: true,
      instructions: 'Be brief.',
      reasoning: { effort: 'medium' },
    });
    // OpenAI turns down a plan's question that says how long the answer may be, among others.
    expect(Object.keys(body).sort()).toEqual([
      'input',
      'instructions',
      'model',
      'reasoning',
      'store',
      'stream',
    ]);
  });

  it('reads an answer whose last piece leaves the text out', async () => {
    const { openAi } = await linked();
    openAi.answer = () =>
      streamed(
        { type: 'response.output_item.done', item: { type: 'reasoning', summary: [] } },
        { type: 'response.output_item.done', item: said('Yes') },
        { type: 'response.completed', response: { output: [] } },
      );
    expect((await ask(openAi)).text).toBe('Yes');
  });

  // OpenAI leaves the content type off a plan's answers, or calls them plain text.
  it.each<Record<string, string>>([{}, { 'content-type': 'text/plain; charset=utf-8' }])(
    'reads an answer in pieces that does not say it is one (%o)',
    async (headers) => {
      const { openAi } = await linked();
      openAi.answer = () => new Response(answers('Yes').body, { headers });
      expect((await ask(openAi)).text).toBe('Yes');
      const problem = { error: { code: 'subscription_sharing_usage_limit_exceeded' } };
      const failed = piece({ type: 'response.failed', response: problem });
      openAi.answer = () => sent(failed, headers);
      await expect(ask(openAi)).rejects.toThrow("Your ChatGPT plan's limit is used up for now.");
      // One JSON reply is still read as one.
      openAi.answer = () => sent(JSON.stringify({ output: [said('In one piece')] }), headers);
      expect((await ask(openAi)).text).toBe('In one piece');
    },
  );

  it("leaves out what the model says on the way to its answer, and what isn't an event", async () => {
    const { openAi } = await linked();
    const output = [
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'Hm.' }] },
      said('Let me look.', { phase: 'commentary' }),
      said('{"ok":true}', { phase: 'final_answer' }),
    ];
    openAi.answer = () =>
      sent(
        `: ping\n\n${output.map((item) => piece({ type: 'response.output_item.done', item })).join('')}data: [DONE]\n\n${piece({ type: 'response.done', response: {} })}`,
      );
    expect((await ask(openAi, undefined, { schema: SCHEMA })).text).toBe('{"ok":true}');
    expect((await ask(openAi)).text).toBe('{"ok":true}');
    expect(openAi.asked).toHaveLength(2);

    output.pop();
    expect((await ask(openAi)).text).toBe('Let me look.');
    output.pop();
    await expect(ask(openAi)).rejects.toThrow('ChatGPT returned no text (reasoning).');
  });

  it('keeps several messages apart', async () => {
    const { openAi } = await linked();
    openAi.answer = () =>
      streamed({ type: 'response.completed', response: { output: [said('One.'), said('Two.')] } });
    expect((await ask(openAi)).text).toBe('One.\n\nTwo.');
  });

  it('spells an answer out when only its letters came', async () => {
    const { openAi } = await linked();
    const letters = (item_id: string, delta: string) => ({
      type: 'response.output_text.delta',
      item_id,
      delta,
    });
    openAi.answer = () =>
      streamed(letters('a', 'Y'), letters('a', 'es'), letters('b', '!'), {
        type: 'response.completed',
        response: { output: [] },
      });
    expect((await ask(openAi)).text).toBe('Yes\n\n!');
    // The same without the names in front.
    const all = ['No', '.'].map((d) => `data: ${JSON.stringify(letters('a', d))}\n\n`).join('');
    openAi.answer = () => sent(`${all}data: {"type":"response.completed"}\r\n\r\n`);
    expect((await ask(openAi)).text).toBe('No.');
  });

  it('takes a refusal that comes as a piece for one', async () => {
    const { openAi } = await linked();
    const code = 'subscription_sharing_unsupported_capability';
    openAi.answer = ({ body }) =>
      body.text
        ? streamed({ type: 'error', error: { code, param: 'text.format' } })
        : answers('{"ok":true}');
    expect((await ask(openAi, newModel(), { schema: SCHEMA })).text).toBe('{"ok":true}');
    openAi.answer = () => streamed({ type: 'error', code: 'server_is_overloaded' });
    await expect(ask(openAi)).rejects.toThrow('of its own right now (HTTP 500, server_is_over');
    await updateSettings(db, { aiProvider: 'chatgpt_plan' });
    openAi.answer = () => refuses(429, 'subscription_sharing_usage_limit_exceeded');
    expect(await api(openAi)('POST', '/v1/ai/ask', { question: 'Is it?' })).toMatchObject({
      status: 503,
      body: { error: 'ai_unavailable', trouble: 'plan_limit' },
    });
  });

  it('takes no half answers, and says where they broke off', async () => {
    const { openAi } = await linked();
    const half = (item: object) =>
      streamed({ type: 'response.output_item.done', item }, { type: 'response.x' });
    openAi.answer = () => half(said('Half'));
    await expect(ask(openAi)).rejects.toThrow(
      "ChatGPT's answer broke off on the way (response.x). Try again in a minute.",
    );
    openAi.answer = () => half(said('On it', { status: 'completed', phase: 'commentary' }));
    await expect(ask(openAi)).rejects.toThrow('broke off');
    // This one says by itself that it is whole.
    openAi.answer = () => half(said('All of it', { status: 'completed' }));
    expect((await ask(openAi)).text).toBe('All of it');
    openAi.answer = () =>
      streamed({
        type: 'response.failed',
        response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
      });
    await expect(ask(openAi)).rejects.toThrow("Your ChatGPT plan's limit is used up for now.");
  });

  it('asks for JSON in words when a plan takes no form for it, and remembers that', async () => {
    const { openAi } = await linked();
    const model = newModel();
    openAi.answer = ({ body }) =>
      body.text
        ? refuses(400, 'subscription_sharing_unsupported_capability', 'text.format')
        : answers('```json\n{"ok":true}\n```');
    expect((await ask(openAi, model, { schema: SCHEMA })).text).toContain('"ok":true');
    expect(openAi.asked.map((a) => a.body.text?.format.strict)).toEqual([true, false, undefined]);
    expect(openAi.asked[2]!.body.instructions).toContain(JSON.stringify(SCHEMA));
    await ask(openAi, model, { schema: SCHEMA });
    expect(openAi.asked).toHaveLength(4);
  });

  it('asks in words once more when the plan took the form but passed over it', async () => {
    const { openAi } = await linked();
    const model = newModel();
    openAi.answer = ({ body }) => answers(body.text ? 'Yes, all is fine.' : '{"ok":true}');
    expect((await ask(openAi, model, { schema: SCHEMA })).text).toBe('{"ok":true}');
    expect(openAi.asked).toHaveLength(2);

    openAi.answer = () => answers('No idea.');
    await expect(ask(openAi, model, { schema: SCHEMA })).rejects.toThrow(
      'ChatGPT answered in another form than Passbook asked for (8 letters).',
    );
    expect(openAi.asked).toHaveLength(3);
  });

  it('says what went wrong on the way', async () => {
    const { openAi } = await linked();
    const says = (answer: () => Response) => {
      openAi.answer = answer;
      return ask(openAi).then(
        () => 'answered',
        (e: Error) => e.message,
      );
    };
    const page = { 'content-type': 'text/html; charset=utf-8' };
    expect(await says(() => sent('<html>made up</html>', page))).toBe(
      "ChatGPT sent something Passbook can't read (HTTP 200, text/html). Try again in a minute.",
    );
    expect(await says(() => sent('{"output": [', {}))).toContain('(HTTP 200)');
    expect(await says(() => new Response(null))).toContain("can't read (HTTP 200)");
    const fails = (error: Error) => () => {
      throw error;
    };
    expect(await says(fails(new DOMException('made up', 'TimeoutError')))).toBe(
      'ChatGPT gave no answer in 90 seconds. Try again, or pick less thinking in Settings, AI.',
    );
    expect(await says(fails(new TypeError('made up')))).toBe(
      'ChatGPT could not be reached (TypeError). Try again in a minute.',
    );
    expect(await says(fails(new Error('made up')))).toBe(
      'ChatGPT could not be reached. Try again in a minute.',
    );
  });

  it('says what OpenAI made of it, in words that help', async () => {
    const { openAi } = await linked();
    const says = async (status: number, code: string, param?: string) => {
      openAi.answer = () => refuses(status, code, param);
      return ask(openAi).then(
        () => 'answered',
        (e: Error) => e.message,
      );
    };
    expect(await says(400, 'subscription_sharing_usage_limit_exceeded')).toContain(
      "plan's limit is used up",
    );
    expect(
      await says(429, 'subscription_sharing_workplace_individual_usage_limit_exceeded'),
    ).toContain('workspace');
    expect(await says(403, 'subscription_sharing_user_not_eligible')).toContain('Plus and Pro');
    expect(await says(403, 'chatpass_v2_scope_not_authorized')).toContain('Link it again');
    expect(await says(404, 'model_not_found')).toContain('Pick another');
    expect(await says(429, 'rate_limit_exceeded')).toContain('Try again in a minute');
    expect(await says(502, '')).toContain('trouble of its own');
    // Its short names for what was wrong are shown, and no sentence it wrote.
    expect(await says(400, 'subscription_sharing_unsupported_capability', 'input[0].content')).toBe(
      'ChatGPT could not answer (HTTP 400, subscription_sharing_unsupported_capability, input[0].content).',
    );
    expect(await says(400, 'made up words', 'your question')).toBe(
      'ChatGPT could not answer (HTTP 400).',
    );
    // Other ways OpenAI is known to put it.
    const error = { type: 'usage_limit_reached', message: 'made up' };
    openAi.answer = () => Response.json({ error }, { status: 429 });
    await expect(ask(openAi)).rejects.toThrow('is used up for now');
    openAi.answer = () => Response.json({ detail: { code: 'model_not_found' } }, { status: 400 });
    await expect(ask(openAi)).rejects.toThrow('Pick another');
  });

  it('tries again when OpenAI could not look up the plan', async () => {
    const { openAi } = await linked();
    openAi.next = [() => refuses(503, 'subscription_sharing_usage_unavailable')];
    expect((await ask(openAi)).text).toBe('{"ok":true}');
  });
});

describe('staying linked', () => {
  it('renews the sign-in before it runs out, once for everyone who asks', async () => {
    const { openAi } = await linked();
    await ask(openAi);
    expect(openAi.renewals).toBe(0);
    openAi.later(56 * 60_000);
    let go = () => {};
    openAi.slow = new Promise<void>((resolve) => (go = resolve));
    const both = Promise.all([ask(openAi), ask(openAi)]);
    setTimeout(go, 50);
    await both;
    expect(openAi.renewals).toBe(1);
    expect(openAi.asked.map((a) => a.token)).toEqual(['access-2', 'access-3', 'access-3']);

    openAi.later(HOUR);
    await ask(openAi);
    expect(openAi.renewals).toBe(2);
  });

  it('gets another when OpenAI turns one down before its time', async () => {
    const { openAi } = await linked();
    openAi.answer = ({ token }) => (token === 'access-2' ? refuses(401, 'x') : answers('Hi'));
    expect((await ask(openAi)).text).toBe('Hi');
    expect(openAi.renewals).toBe(1);
  });

  it('keeps the link through trouble on the way', async () => {
    const { openAi } = await linked();
    // Four minutes are left, which is enough for one more question.
    openAi.later(56 * 60_000);
    openAi.next = [() => new Response('down', { status: 502 })];
    expect((await ask(openAi)).text).toBe('{"ok":true}');
    openAi.later(HOUR);
    openAi.next = [
      () => {
        throw new TypeError('no network');
      },
    ];
    await expect(ask(openAi)).rejects.toThrow(
      'OpenAI could not renew the link with your ChatGPT plan just now. Try again in a minute.',
    );
    openAi.next = [() => Response.json({ error: { code: 'made_up' } }, { status: 500 })];
    await expect(ask(openAi)).rejects.toThrow('just now (HTTP 500, made_up). Try again');
    expect((await ask(openAi)).text).toBe('{"ok":true}');
  });

  it('says when OpenAI ended it, and can be linked again', async () => {
    const { openAi } = await linked();
    openAi.later(HOUR);
    openAi.next = [
      () => Response.json({ error: { code: 'refresh_token_expired' } }, { status: 401 }),
    ];
    await expect(ask(openAi)).rejects.toThrow('has ended. Link it again in Settings, AI.');
    const { body } = await api(openAi)<AiStatusResponse>('GET', '/v1/ai/status');
    expect(body.plan).toEqual({
      account: EMAIL,
      linkedAt: '2026-03-02T10:00:00.000Z',
      ended: true,
    });
    expect(body.configured.chatgpt_plan).toBe(false);
    // It isn't asked again and again about a link that is over.
    await expect(ask(openAi)).rejects.toThrow('has ended');
    expect(openAi.asked).toHaveLength(0);
    await linked(openAi);
    expect((await ask(openAi)).text).toBe('{"ok":true}');
  });

  it('is over when the secret it was encrypted with is another one', async () => {
    const { openAi } = await linked();
    const other = client(openAi.deps, { ...env, CREDENTIALS_SECRET: 'another-invented-secret' });
    const { body } = await other.api<AiStatusResponse>('GET', '/v1/ai/status');
    expect(body.plan).toMatchObject({ ended: true, account: null });
  });

  it('is renewed once a week by the nightly job when nobody asks, unless AI is off', async () => {
    const { openAi } = await linked();
    const night = async () => {
      await db
        .prepare(
          `INSERT INTO nightly_state (id, state, lease_token, lease_until) VALUES (1, ?, NULL, 0)
           ON CONFLICT (id) DO UPDATE SET state = excluded.state`,
        )
        .bind(JSON.stringify({ day: '2099-01-01', phase: 'done', after: '' }))
        .run();
      await runNightlyStep(env, openAi.now, openAi.deps);
    };
    // The row says when it was last saved by the real clock.
    const saved = (days: number) =>
      db
        .prepare("UPDATE connection_credentials SET updated_at = ? WHERE connection_id LIKE '%'")
        .bind(new Date(openAi.now.getTime() - days * 24 * HOUR).toISOString())
        .run();
    openAi.later(6 * 24 * HOUR);
    await saved(6);
    await night();
    expect(openAi.renewals).toBe(0);
    await saved(8);
    await updateSettings(db, { aiEnabled: false });
    await night();
    expect(openAi.renewals).toBe(0);
    await updateSettings(db, { aiEnabled: true });
    await night();
    expect(openAi.renewals).toBe(1);
  });
});

describe('the models of a plan', () => {
  const models = (openAi: FakeOpenAi) =>
    api(openAi)<AiModelsResponse>('GET', '/v1/ai/models?provider=chatgpt_plan');

  it("come in OpenAI's order with the levels each takes, without the ones it keeps back", async () => {
    const { openAi } = await linked();
    expect((await models(openAi)).body).toEqual({
      provider: 'chatgpt_plan',
      usual: 'gpt-6.2-sol',
      models: [
        { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', thinking: ['high'] },
        { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', thinking: ['low', 'medium'] },
      ],
    });
  });

  it('start with the first one when the plan lacks the usual one', async () => {
    const openAi = new FakeOpenAi();
    openAi.models = LISTED.slice(0, 1);
    await updateSettings(db, { aiProvider: 'chatgpt_plan' });
    const { status } = await linked(openAi);
    expect(status.model).toBe('gpt-6.3-astra');
    await ask(openAi);
    expect(openAi.asked[0]!.body.model).toBe('gpt-6.3-astra');

    // Once the plan has it, it is used from the next question on.
    openAi.models = LISTED;
    expect((await models(openAi)).body.usual).toBe('gpt-6.2-sol');
    await ask(openAi);
    expect(openAi.asked[1]!.body.model).toBe('gpt-6.2-sol');
  });

  it('are the general ones when OpenAI sends its plain list', async () => {
    const { openAi } = await linked();
    openAi.next = [
      () =>
        Response.json({
          data: [{ id: 'gpt-6-image' }, { id: 'gpt-6-luna' }, { id: 'gpt-6.2-sol' }],
        }),
    ];
    expect((await models(openAi)).body.models.map((m) => m.id)).toEqual([
      'gpt-6.2-sol',
      'gpt-6-luna',
    ]);
  });
});
