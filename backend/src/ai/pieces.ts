import type { AiProvider } from '@manaclaude/shared';
import { brokeOff, unreadable, type Problem } from './trouble';

/** What a service in OpenAI's language sends back: one JSON reply, or an answer in pieces. */

/** One thing the model made: a message, or a thought. */
export interface Item {
  type?: string;
  status?: string;
  /** "commentary" is what it says on the way to its answer. */
  phase?: string | null;
  content?: { type?: string; text?: string }[] | null;
}

interface Reply {
  output?: Item[];
  error?: Problem | null;
}

/** What one piece holds. Which fields it has depends on its name. */
interface Piece extends Problem {
  type?: string;
  item?: Item;
  item_id?: string;
  delta?: string;
  response?: Reply;
  error?: Problem;
}

export type Answer = { reply: unknown; problem?: undefined } | { status: number; problem: Problem };

/** A few letters of the answer. They come by the hundreds, so they are only read when nothing else has the text. */
const LETTERS = 'response.output_text.delta';

/** The name in front of a piece and what it holds, from its lines. */
function partsOf(lines: string): { name: string; data: string } {
  let name = '';
  let data = '';
  for (const line of lines.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  return { name, data };
}

/** null for what isn't an event, such as the "[DONE]" some streams end with. */
function pieceIn(data: string): Piece | null {
  try {
    const piece: unknown = JSON.parse(data);
    return typeof piece === 'object' && piece !== null ? piece : null;
  } catch {
    return null;
  }
}

/** The messages, spelled out by their letters alone. */
function spelledOut(letters: string[]): Item[] {
  const texts = new Map<string, string>();
  for (const lines of letters) {
    const { item_id: id = '', delta = '' } = pieceIn(partsOf(lines).data) ?? {};
    texts.set(id, (texts.get(id) ?? '') + delta);
  }
  return [...texts.values()].map((text) => ({
    type: 'message',
    content: [{ type: 'output_text', text }],
  }));
}

/** A refusal that comes as a piece has no HTTP status, so it gets the one it would have had. */
const refusal = (problem: Problem): Answer => ({
  status: /unsupported|invalid/.test(problem.code ?? '') ? 400 : 500,
  problem,
});

const hasContent = (items: Item[] | undefined): boolean =>
  Boolean(items?.some((i) => i.content?.some((c) => c.text || c.type === 'refusal')));

/** Puts the pieces back together as they come in. */
function puzzle() {
  const items: Item[] = [];
  const letters: string[] = [];
  let last = '';

  /** The last piece should repeat everything, but not every service does. */
  const whole = (reply: Reply): Answer => {
    const output = [reply.output, items].find(hasContent) ?? spelledOut(letters);
    return { reply: { ...reply, output: output.length ? output : (reply.output ?? items) } };
  };

  return {
    /** The name of the last piece, to say where an answer broke off. */
    last: () => last,
    /** Takes the lines of one piece. Gives the answer once it is whole. */
    take(lines: string): Answer | null {
      if (lines.startsWith(`event: ${LETTERS}`)) {
        last = LETTERS;
        letters.push(lines);
        return null;
      }
      const { name, data } = partsOf(lines);
      const piece = name.endsWith('.delta') ? null : pieceIn(data);
      last = piece?.type || name || last;
      if (!piece) return null;
      switch (last) {
        case LETTERS:
          letters.push(lines);
          return null;
        case 'response.output_item.done':
          if (piece.item) items.push(piece.item);
          return null;
        case 'response.completed':
        case 'response.done':
        case 'response.incomplete':
          return whole(piece.response ?? {});
        case 'response.failed':
          return refusal(piece.response?.error ?? {});
        case 'error':
          return refusal(piece.error ?? piece);
        default:
          return null;
      }
    },
    /** What there is when nothing more comes. Half an answer is none, but a message can say by itself that it is whole. */
    atEnd(): Answer | null {
      const message = items.findLast((i) => i.type === 'message');
      return message?.status === 'completed' && message.phase !== 'commentary' ? whole({}) : null;
    },
  };
}

/**
 * Reads the body of an answer. OpenAI sends a plan's answer in pieces without
 * saying so in its headers, so the first letter decides: JSON starts with a
 * bracket, and pieces never do.
 */
export async function readAnswer(res: Response, provider: AiProvider): Promise<Answer> {
  const what = res.headers.get('content-type')?.split(';')[0]!.trim() || 'no type';
  if (!res.body) throw unreadable(provider, res.status, what);
  const pieces = puzzle();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  let isJson: boolean | null = null;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      isJson ??= rest.trim() ? /^\s*[{[]/.test(rest) : null;
      if (isJson) {
        if (!done) continue;
        const reply = pieceIn(rest);
        if (!reply) throw unreadable(provider, res.status, what);
        return { reply };
      }
      // A blank line ends each piece.
      const all = (done ? `${rest}\n\n` : rest).replaceAll('\r\n', '\n').split('\n\n');
      rest = all.pop()!;
      for (const lines of all) {
        const answer = pieces.take(lines);
        if (answer) return answer;
      }
      if (!done) continue;
      const answer = pieces.atEnd();
      if (answer) return answer;
      throw pieces.last()
        ? brokeOff(provider, pieces.last())
        : unreadable(provider, res.status, what);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Why a request was turned down, in the service's own short names. */
export async function problemIn(res: Response): Promise<Problem> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const said = body?.error ?? body?.detail;
  return typeof said === 'object' && said !== null ? said : {};
}
