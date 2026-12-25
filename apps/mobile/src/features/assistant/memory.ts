import type { AssistantStepRequest } from '@manaclaude/shared';
import { getBackendConfig } from '../../data/backend/config';

type Earlier = NonNullable<AssistantStepRequest['before']>[number];

/**
 * The last few requests and how each ended, so that "make that 50" or "the
 * same for May" means something to the AI. In memory only, and only for the
 * backend they were made on.
 */
const KEPT = 5;
/** The Worker takes this much of each. */
const LONGEST = 1000;

let kept: Earlier[] = [];
let scope = '';

export function remember(goal: string, ended: string): void {
  kept = [...remembered(), { goal: goal.slice(0, LONGEST), ended: ended.slice(0, LONGEST) }].slice(
    -KEPT,
  );
}

export function remembered(): Earlier[] {
  const now = getBackendConfig().scope;
  if (now !== scope) {
    scope = now;
    kept = [];
  }
  return kept;
}

export function forgetForTests(): void {
  kept = [];
}
