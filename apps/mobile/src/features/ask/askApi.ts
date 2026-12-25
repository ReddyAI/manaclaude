import {
  THINKING_WAIT_MS,
  USUAL_THINKING,
  type AiStatusResponse,
  type AskHistoryTurn,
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

/**
 * POST /v1/ai/ask. 409 `ai_disabled` when AI is switched off (nothing is
 * sent to any AI), 503 `ai_unavailable` when the AI could not answer.
 * `history` is the conversation so far, oldest first (see askHistory).
 */
export async function askQuestion(
  question: string,
  history: AskHistoryTurn[] = [],
): Promise<string> {
  const body: AskRequest = history.length > 0 ? { question, history } : { question };
  return (await api<AskResponse>('POST', '/v1/ai/ask', body, { timeoutMs: aiWaitMs() })).answer;
}
