import http from 'node:http';
import type { AssistantStep, AssistantStepResponse } from '@manaclaude/shared';
import { AI_PORT } from './worker';

/**
 * A stand-in for an AI service on 127.0.0.1, for the assistant's tests. The
 * real Worker sends it the real prompt; a test answers what a model would.
 */

/** What the model is shown, taken apart again. */
export class Look {
  readonly title: string;
  readonly page: string;
  constructor(
    readonly prompt: string,
    /** Which model was asked, how hard to think, and with what key. */
    readonly asked: { model?: string; thinking?: string; key?: string },
  ) {
    this.title = /^(?:Page|Form) in front: (.*)$/m.exec(prompt)?.[1] ?? '';
    this.page = /<page>\n([\s\S]*)\n<\/page>/.exec(prompt)?.[1] ?? '';
  }
  /** The line of a control, by words on it. */
  line(words: string | RegExp): string | undefined {
    const re = typeof words === 'string' ? null : words;
    return this.page
      .split('\n')
      .find((l) => /^\[\d+\]/.test(l) && (re ? re.test(l) : l.includes(`"${words}"`)));
  }
  private number(words: string | RegExp): number {
    const line = this.line(words);
    if (!line) throw new Error(`No control ${words} in\n${this.page}`);
    return Number(/^\[(\d+)\]/.exec(line)![1]);
  }
  tap = (words: string | RegExp): AssistantStep => ({
    do: 'tap',
    on: this.number(words),
    text: null,
  });
  type = (words: string | RegExp, text: string): AssistantStep => ({
    do: 'type',
    on: this.number(words),
    text,
  });
}

export const openPage = (id: string): AssistantStep => ({ do: 'open', on: null, text: id });

/** A question from the Ask page, taken apart again. */
export interface Asked {
  question: string;
  /** What is the same for every round: the rules, the accounts and the totals. */
  facts: string;
  /** What it looked up so far. */
  found: string[];
}

/** What a model answers it with: text, or what to look up first. */
export type AskReply = string | { look: Record<string, string>[] };

function askedIn(system: string, prompt: string): Asked | null {
  const question = /^Question: (.*)$/m.exec(prompt)?.[1];
  if (!question || !system.startsWith('You answer questions')) return null;
  const found = [...prompt.matchAll(/<found>\n([\s\S]*?)\n<\/found>/g)].map((m) => m[1]!);
  return { question, facts: system, found };
}

/** What it says it has. */
export const FAKE_MODELS = ['demo-large', 'demo-small'];

export interface FakeAi {
  looks: Look[];
  /** What went wrong while answering, for the test to fail on. */
  problems: string[];
  close(): Promise<void>;
}

export async function startFakeAi(
  answer: (look: Look, turn: number) => Partial<AssistantStepResponse>,
  ask: (asked: Asked) => AskReply = () => 'The test did not expect a question.',
): Promise<FakeAi> {
  const looks: Look[] = [];
  const problems: string[] = [];
  const server = http.createServer((req, res) => {
    const send = (body: object) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET') return send({ data: FAKE_MODELS.map((id) => ({ id })) });
    let raw = '';
    req.on('data', (part: Buffer) => (raw += part.toString()));
    req.on('end', () => {
      const body = JSON.parse(raw) as {
        model?: string;
        reasoning_effort?: string;
        messages: { role: string; content: string }[];
      };
      const said = (role: string) => body.messages.find((m) => m.role === role)?.content ?? '';
      const asked = askedIn(said('system'), said('user'));
      if (asked) {
        const reply = ask(asked);
        const text = typeof reply === 'string';
        const content = JSON.stringify({
          answer: text ? reply : null,
          look: text ? [] : reply.look,
        });
        return send({ choices: [{ message: { role: 'assistant', content } }] });
      }
      const look = new Look(said('user'), {
        model: body.model,
        thinking: body.reasoning_effort,
        key: req.headers.authorization?.replace('Bearer ', ''),
      });
      looks.push(look);
      let reply: Partial<AssistantStepResponse>;
      try {
        reply = answer(look, looks.length);
      } catch (e) {
        problems.push(String(e));
        // The assistant shows this, and a test that waits for it to be done fails with it.
        reply = { status: 'stuck', say: `The test did not expect this page. ${String(e)}` };
      }
      const content = JSON.stringify({
        status: 'working',
        say: '',
        choices: [],
        steps: [],
        ...reply,
      });
      send({ choices: [{ message: { role: 'assistant', content } }] });
    });
  });
  await new Promise<void>((resolve) => server.listen(AI_PORT, '127.0.0.1', resolve));
  return {
    looks,
    problems,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
