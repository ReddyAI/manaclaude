import {
  THINKING_WAIT_MS,
  USUAL_THINKING,
  type AiStatusResponse,
  type AskHistoryTurn,
  type AskLookup,
  type AskRequest,
  type AskResponse,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { getSettings } from '../../data/settingsStore';

/** The longest an answer is waited for. A model that thinks harder takes longer. */
export function aiWaitMs(): number {
  const { aiProvider, aiChoices } = getSettings();
  return THINKING_WAIT_MS[aiChoices?.[aiProvider]?.thinking ?? USUAL_THINKING];
}

/** Said when that time is up. */
export const AI_TOO_SLOW =
  'The AI took too long, so the app stopped waiting. Less thinking, or a faster model, helps: Settings, AI.';

/** GET /v1/ai/status: what the Worker's AI is set to and today's Workers AI calls. */
export function getAiStatus(): Promise<AiStatusResponse> {
  return api<AiStatusResponse>('GET', '/v1/ai/status');
}

export interface Answer {
  answer: string;
  /** What the AI had looked up for it, in order. */
  looked: AskLookup[];
}

/** The backend stops the look-ups long before this. */
const ROUNDS = 12;

/**
 * POST /v1/ai/ask, again each time the AI wants to look something up before it
 * answers. `onLooked` gets everything looked up so far, `history` is the
 * conversation before it, oldest first (see askHistory). Null once `signal`
 * says to stop. 409 `ai_disabled` when AI is switched off (nothing is sent to
 * any AI), 503 `ai_unavailable` when the AI could not answer.
 */
export async function askQuestion(
  question: string,
  history: AskHistoryTurn[] = [],
  { signal, onLooked }: { signal?: AbortSignal; onLooked?: (looked: AskLookup[]) => void } = {},
): Promise<Answer | null> {
  let looked: AskLookup[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const body: AskRequest = {
      question,
      ...(history.length > 0 ? { history } : {}),
      // A backend from before look-ups passes over this and answers at once.
      looked: looked.map(({ label, found }) => ({ label, found })),
    };
    const reply = await api<AskResponse>('POST', '/v1/ai/ask', body, { timeoutMs: aiWaitMs() });
    if (signal?.aborted) return null;
    if (!reply.looked?.length) return { answer: reply.answer, looked };
    looked = [...looked, ...reply.looked];
    onLooked?.(looked);
  }
  throw new Error('The AI kept looking things up and never answered. Ask it another way.');
}
