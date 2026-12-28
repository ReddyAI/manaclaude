import { PROBLEM_LIMITS, PROBLEM_SHAPES, type ProblemStep } from '@manaclaude/shared';

/**
 * The last 200 things that happened in the app, for a crash report: which page
 * opened, which button, which request with its status. Never an amount, a name or
 * what was typed. They stay on this phone until a report takes them along.
 */
export interface Step {
  /** Milliseconds since 1970. */
  at: number;
  did: ProblemStep['did'];
  what: string;
  status?: number;
}

let steps: Step[] = [];
let onNew: (() => void) | null = null;

export function noteStep(did: Step['did'], what: string, status?: number): void {
  steps.push({
    at: Date.now(),
    did,
    // Better nothing than something that shouldn't be here.
    what: PROBLEM_SHAPES.what.test(what) ? what : '*',
    ...(status !== undefined && { status }),
  });
  if (steps.length > PROBLEM_LIMITS.steps) steps = steps.slice(-PROBLEM_LIMITS.steps);
  onNew?.();
}

export const stepsSoFar = (): readonly Step[] => steps;

/** The ones from before the app was started, in front of the new ones. */
export function putBefore(earlier: readonly Step[]): void {
  steps = [...earlier, ...steps].slice(-PROBLEM_LIMITS.steps);
}

/** Calls this after each new one. */
export function watchSteps(listener: (() => void) | null): void {
  onNew = listener;
}

/** The page that was open at a moment, by its route. "" when it isn't known. */
export const pageAt = (at: number): string =>
  steps.findLast((s) => s.did === 'opened' && s.at <= at)?.what ?? '';

/** The keys that write a PIN or an amount: which one was pressed isn't noted at all. */
const TYPING = /^(?:pin-\d|pad-)/;

/**
 * Buttons whose test id ends in a name you gave, or one of a shop or a bank. The name
 * is cut off. A test looks for new ones.
 */
export const NAMED = [
  'bill-forget-',
  'category-shop-',
  'eb-bank-',
  'part-',
  'payer-remove-',
  'year-shop-',
] as const;

/** A button by its test id, with a "*" for what it stands for; null for one that isn't noted. */
export function buttonName(testID: string): string | null {
  if (TYPING.test(testID)) return null;
  const named = NAMED.find((n) => testID.startsWith(n));
  if (named) return `${named}*`;
  const words = /^[a-z]+(?:-[a-z]+)*/.exec(testID)?.[0] ?? '';
  return (words.length === testID.length ? words : `${words}*`).slice(0, 80);
}

export function notePress(testID: string | undefined): void {
  const name = testID && buttonName(testID);
  if (name) noteStep('pressed', name);
}
