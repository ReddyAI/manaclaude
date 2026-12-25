import type { AiJobResponse } from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';

/** The jobs POST /v1/ai/jobs/:job runs, in the order the nightly run does them. */
export const AI_JOBS = [
  { job: 'merchants', label: 'Clean up merchant names' },
  { job: 'categorize', label: 'Categorize transactions' },
  { job: 'recurring', label: 'Find bills and subscriptions' },
  { job: 'alerts', label: 'Check for duplicate, unusual and higher charges' },
  { job: 'recap_week', label: "Write last week's recap" },
  { job: 'recap_month', label: "Write last month's recap" },
] as const;

export type AiJobName = (typeof AI_JOBS)[number]['job'];

export function runAiJob(job: AiJobName): Promise<AiJobResponse> {
  return api<AiJobResponse>('POST', `/v1/ai/jobs/${job}`);
}

/** What one run did, in plain words. */
export function aiJobText(r: AiJobResponse): string {
  const what =
    r.changed === 0
      ? 'Done. Nothing needed changing.'
      : `Done. ${r.changed} ${r.changed === 1 ? 'item' : 'items'} changed or added.`;
  const how = r.usedAi ? 'It used AI.' : 'It used rules and plain numbers only, no AI.';
  return [what, how, r.note?.trim() || null].filter(Boolean).join(' ');
}

/**
 * 409 `ai_job_in_progress` (Codex's #73): the same job is already running on
 * the Worker, started by the nightly run or another device.
 */
export function isJobRunning(e: unknown): boolean {
  return e instanceof BackendError && e.status === 409 && e.code === 'ai_job_in_progress';
}

export const JOB_RUNNING_TEXT =
  'This job is already running on your backend. Its changes show in the app once it finishes.';
