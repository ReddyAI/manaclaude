import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AssistantStepResponse } from '@manaclaude/shared';
import { Look } from './fakeAi';
import { AI_PORT } from './worker';

/**
 * A stand-in for signing in with ChatGPT and for what a plan answers, on
 * 127.0.0.1 (`CHATGPT_STAND_IN_URL` in harness/worker.ts). It keeps to OpenAI's
 * rules: a code works once and only for the app that asked for it, a plan takes
 * no setting it doesn't know, and an answer comes in pieces without saying so
 * in its headers. All of it is invented.
 */
export interface FakeChatGpt {
  account: string;
  looks: Look[];
  /** Links it was told are over. */
  revoked: string[];
  problems: string[];
  /** From now on, whether the plan's limit is used up. */
  useUp(yes: boolean): void;
  close(): Promise<void>;
}

/** What a plan's question may hold, of the settings that matter here. */
const TAKEN = ['model', 'instructions', 'input', 'reasoning', 'text', 'store', 'stream'];

export async function startFakeChatGpt(
  answer: (look: Look) => Partial<AssistantStepResponse>,
): Promise<FakeChatGpt> {
  const account = 'e2e.plan@example.test';
  const looks: Look[] = [];
  const revoked: string[] = [];
  const problems: string[] = [];
  const codes = new Map<string, { challenge: string; nonce: string }>();
  const token = 'e2e-invented-plan-token';
  let usedUp = false;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, `http://127.0.0.1:${AI_PORT}`);
    const say = (status: number, type: string | null, body: string) => {
      res.writeHead(status, type === null ? {} : { 'content-type': type });
      res.end(body);
    };
    const send = (body: object, status = 200) =>
      say(status, 'application/json', JSON.stringify(body));
    const no = (code: string) => {
      problems.push(code);
      send({ error: { code, message: code } }, 400);
    };

    let raw = '';
    req.on('data', (part: Buffer) => (raw += part.toString()));
    req.on('end', () => {
      const form = new URLSearchParams(raw);
      switch (`${req.method} ${url.pathname}`) {
        case 'GET /chatgpt/authorize': {
          const q = url.searchParams;
          const code = `e2e-code-${codes.size + 1}`;
          codes.set(code, { challenge: q.get('code_challenge')!, nonce: q.get('nonce')! });
          const back = new URL(q.get('redirect_uri')!);
          back.search = new URLSearchParams({
            code,
            state: q.get('state')!,
            client_id: 'e2e-invented-client',
          }).toString();
          return say(
            200,
            'text/html; charset=utf-8',
            `<!doctype html><title>Sign in</title><a href="${back.href.replaceAll('&', '&amp;')}">Allow</a>`,
          );
        }
        case 'POST /chatgpt/oauth/token': {
          const kept = codes.get(form.get('code') ?? '');
          codes.delete(form.get('code') ?? '');
          const proof = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
          if (kept?.challenge !== proof) return no('invalid_grant');
          const claims = { aud: 'e2e-invented-client', nonce: kept.nonce, email: account };
          return send({
            access_token: token,
            refresh_token: 'e2e-invented-plan-renewal',
            expires_in: 3600,
            scope: 'openid resource.invoke chatgpt.tokens.use.direct',
            id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`,
          });
        }
        case 'POST /chatgpt/oauth/revoke':
          revoked.push(form.get('token')!);
          return send({});
        case 'GET /chatgpt/models':
          return send({
            models: ['gpt-6.2-sol', 'gpt-6.2-luna'].map((slug) => ({
              slug,
              visibility: 'list',
              supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }],
            })),
          });
        case 'POST /chatgpt/responses': {
          const body = JSON.parse(raw) as {
            model: string;
            reasoning?: { effort?: string };
            input: { content: { type: string; text?: string }[] }[];
          };
          const extra = Object.keys(body).filter((k) => !TAKEN.includes(k));
          if (extra.length) return no(`unsupported: ${extra.join(', ')}`);
          const prompt = body.input[0]!.content.find((c) => c.type === 'input_text')!.text!;
          if (usedUp)
            return send({ error: { type: 'usage_limit_reached', message: 'Used up.' } }, 429);
          const look = new Look(prompt, {
            model: body.model,
            thinking: body.reasoning?.effort,
            key: req.headers.authorization?.replace('Bearer ', ''),
          });
          const question = /^Question: /m.test(prompt);
          if (!question) looks.push(look);
          let text: string;
          try {
            text = question
              ? 'You spent $412.35.'
              : JSON.stringify({
                  status: 'working',
                  say: '',
                  choices: [],
                  steps: [],
                  ...answer(look),
                });
          } catch (e) {
            return no(String(e));
          }
          const item = { type: 'message', content: [{ type: 'output_text', text }] };
          const events = [
            { type: 'response.output_text.delta', delta: text },
            { type: 'response.output_item.done', item },
            { type: 'response.completed', response: { output: [] } },
          ];
          return say(
            200,
            null,
            events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
          );
        }
        default:
          return no(`Nothing at ${req.method} ${url.pathname}`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(AI_PORT, '127.0.0.1', resolve));
  return {
    account,
    looks,
    revoked,
    problems,
    useUp: (yes) => void (usedUp = yes),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
