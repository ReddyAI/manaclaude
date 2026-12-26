import {
  AI_SERVICE_NAMES,
  THINKING_NAMES,
  aiModelName,
  type AiStatusResponse,
  type AiTrouble,
  type AskHistoryTurn,
} from '@manaclaude/shared';
import { BackendError, errorText } from '../../data/backend/client';
import { AI_TOO_SLOW } from './askApi';

/** A backend this new looks things up by itself; an older one answers from the totals alone. */
export const looksThingsUp = (status: AiStatusResponse | null | undefined): boolean =>
  status?.keys !== undefined;

const FROM_TOTALS = [
  'How much did I spend on restaurants last month?',
  'Which category grew the most since summer?',
  'What were my total expenses in October?',
];
const FROM_ANYTHING = [
  'What were my biggest purchases last month?',
  'Which subscriptions got more expensive?',
  'How much did I spend on groceries each month this year?',
  'What do my investments earn in dividends?',
  'How far am I from my goals?',
];

export const examplesFor = (status: AiStatusResponse | null | undefined): string[] =>
  looksThingsUp(status) ? FROM_ANYTHING : FROM_TOTALS;

/** The Worker takes questions of 3 to 500 characters. */
export const QUESTION_MIN = 3;
export const QUESTION_MAX = 500;

/** What the Worker takes as conversation history with a question (Codex's #73). */
export const HISTORY_TURNS = 5;
export const HISTORY_ANSWER_MAX = 4000;
export const HISTORY_TOTAL_MAX = 8000;

/**
 * The earlier turns to send with a follow-up, oldest first: the newest five
 * that fit the Worker's limits, dropping older turns first. `newestFirst` is
 * the screen's list, newest at the top. A turn the Worker would refuse (an
 * answer over 4000 characters, for one) ends the history there, so the
 * question still goes out.
 */
export function askHistory(newestFirst: { question: string; answer: string }[]): AskHistoryTurn[] {
  const kept: AskHistoryTurn[] = [];
  let total = 0;
  for (const turn of newestFirst) {
    if (kept.length >= HISTORY_TURNS) break;
    const question = turn.question.trim();
    const answer = turn.answer.trim();
    if (
      question.length < QUESTION_MIN ||
      question.length > QUESTION_MAX ||
      answer.length < 1 ||
      answer.length > HISTORY_ANSWER_MAX
    )
      break;
    const size = question.length + answer.length;
    if (total + size > HISTORY_TOTAL_MAX) break;
    total += size;
    kept.push({ question, answer });
  }
  return kept.reverse();
}

/** Why a question cannot be sent yet, or null. */
export function questionProblem(text: string): string | null {
  const q = text.trim();
  if (q.length < QUESTION_MIN) return `Type a question of at least ${QUESTION_MIN} characters.`;
  if (q.length > QUESTION_MAX) return `Use at most ${QUESTION_MAX} characters (${q.length} now).`;
  return null;
}

/** What answers: the model and how hard it thinks. A backend from before models could be picked only says whose it is. */
function answering({ provider, model, thinking }: AiStatusResponse): string {
  const name = model
    ? aiModelName(model)
    : provider === 'openai_compatible'
      ? 'another service'
      : AI_SERVICE_NAMES[provider];
  return thinking ? `${name}, ${THINKING_NAMES[thinking].toLowerCase()} thinking` : name;
}

/** Plain lines about the Worker's AI settings and today's use. */
export function statusLines(s: AiStatusResponse): { headline: string; lines: string[] } {
  if (!s.enabled)
    return {
      headline: 'AI is off',
      lines: ['Nothing is sent to any AI. Turn on AI features in Settings, AI, to ask questions.'],
    };
  const lines: string[] = [];
  const free = s.provider === 'workers_ai';
  const plan = s.provider === 'chatgpt_plan';
  if (!s.configured[s.provider])
    lines.push(
      free
        ? "Cloudflare's AI is not connected to this backend."
        : plan
          ? "Your ChatGPT plan isn't linked. Link it in Settings, AI."
          : 'It has no key yet. Add one in Settings, AI.',
    );
  if (free) {
    lines.push(
      `Today: ${s.workersAiCallsToday} of ${s.workersAiDailyLimit} free calls used. Every AI job on the backend counts, not only questions, and the count starts again at midnight UTC.`,
    );
    if (s.workersAiCallsToday >= s.workersAiDailyLimit)
      lines.push("Today's allowance is used up, so questions will be refused until tomorrow.");
  } else
    lines.push(
      plan
        ? "Each question counts toward your ChatGPT plan's limits, by its length and how much it thinks."
        : 'Each question is billed to your key, by its length and how much it thinks.',
    );
  return { headline: `Answered by ${answering(s)}`, lines };
}

export type AskFailure = {
  kind: 'disabled' | 'unavailable' | 'other';
  text: string;
  trouble?: AiTrouble;
};

/** The answer that did not come, in plain words. */
export function askFailure(e: unknown): AskFailure {
  if (e instanceof BackendError) {
    if (e.status === 409 && e.code === 'ai_disabled')
      return {
        kind: 'disabled',
        text: 'AI is switched off on your backend, so nothing was sent to any AI. To ask questions, turn on AI features in Settings, AI.',
      };
    if (e.status === 503 && e.code === 'ai_unavailable')
      return {
        kind: 'unavailable',
        text: `No answer. ${e.message}`,
        trouble: e.trouble,
      };
    if (e.late) return { kind: 'unavailable', text: `No answer. ${AI_TOO_SLOW}` };
  }
  return { kind: 'other', text: `No answer. ${errorText(e)}` };
}
