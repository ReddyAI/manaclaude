import type {
  Rule,
  RuleInput,
  RulePreviewResponse,
  RuleResponse,
  RuleSaveRequest,
  RuleRunResponse,
  RulesResponse,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';

/** Saving a rule applies every enabled rule to every stored transaction, which can take a while. */
const SAVE_TIMEOUT_MS = 60_000;

/** GET /v1/rules, by priority. */
export async function listRules(): Promise<Rule[]> {
  return (await api<RulesResponse>('GET', '/v1/rules')).rules;
}

const rulePath = (id: string) => `/v1/rules/${encodeURIComponent(id)}`;
/** `?apply=false` saves the rule for future transactions only. */
const applyQuery = (apply: boolean) => (apply ? '' : '?apply=false');

/**
 * POST /v1/rules. The Worker saves the rule, then (unless `apply` is false)
 * applies every enabled rule to every stored transaction and says how many
 * changed (`applied`). With a preview's token, a changed draft or history
 * is refused (409 rule_preview_changed) instead of saved.
 */
export function createRule(input: RuleSaveRequest, apply = true): Promise<RuleResponse> {
  return api<RuleResponse>('POST', `/v1/rules${applyQuery(apply)}`, input, {
    timeoutMs: SAVE_TIMEOUT_MS,
  });
}

/** PUT /v1/rules/:id: the whole rule again. Applies the rules the same way as POST. */
export function updateRule(
  id: string,
  input: RuleSaveRequest,
  apply = true,
): Promise<RuleResponse> {
  return api<RuleResponse>('PUT', `${rulePath(id)}${applyQuery(apply)}`, input, {
    timeoutMs: SAVE_TIMEOUT_MS,
  });
}

/** POST /v1/rules/preview (new) or /v1/rules/:id/preview (edit): what saving would change. */
export function previewRule(id: string | null, input: RuleInput): Promise<RulePreviewResponse> {
  return api<RulePreviewResponse>('POST', `${id ? rulePath(id) : '/v1/rules'}/preview`, input, {
    timeoutMs: SAVE_TIMEOUT_MS,
  });
}

/** DELETE /v1/rules/:id (204). What the rule already changed stays changed. */
export async function deleteRule(id: string): Promise<void> {
  await api<null>('DELETE', rulePath(id));
}

/** POST /v1/rules/run: every enabled rule on every stored transaction. */
export async function runAllRules(): Promise<number> {
  return (await api<RuleRunResponse>('POST', '/v1/rules/run', {}, { timeoutMs: SAVE_TIMEOUT_MS }))
    .changed;
}
