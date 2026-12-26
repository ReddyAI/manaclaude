import { NOTHING_SAVED } from '@manaclaude/shared';
import { isQuestion, LEAD } from './cashCommand';
import { done, stuck, told, type Ending } from './talk';

/**
 * What to make of an AI that says it is done. Its word is not enough: it has
 * said "added" with nothing saved.
 */

/** Asks to see something. Nothing has to be saved for that. */
const TO_SEE =
  /^(?:show|find|search|look|compare|open|go|take me|bring up|list|tell me|give me|explain|check(?! off)|see|view|what|which|how|who|when|where|why)\b/i;

/** Words for changing what is saved, as they are asked for. */
const CHANGE =
  /\b(?:add|set|chang|sav|delet|remov|renam|mov|mark|split|shar|creat|mak|updat|record|log|enter|put|turn|switch|edit|correct|fix|tag|link|attach|paus|cancel|rais|lower|exclud|hid|review|merg|sort|should be)(?:e|es|ed|s|t|ing|ged|ging|ting|led|ling|den)?\b/i;

/** And as an answer says that it was done. */
const CHANGED =
  /\b(?:added|set|changed|saved|deleted|removed|renamed|moved|marked|split|shared|created|updated|recorded|logged|entered|turned|switched|corrected|fixed|tagged|linked|attached|paused|cancell?ed|raised|lowered|excluded|hidden|merged|(?:is|are) (?:\S+ ){0,3}now|now (?:is|has|have|\$))\b/i;

/** "Find the Costco charge and mark it" is a change after all. */
const THEN = /(?:\b(?:and|then)|[,;])\s+(.+)$/i;

/** True for a question, or for "show", "find" and "compare". */
export function asksToSee(goal: string): boolean {
  if (isQuestion(goal)) return true;
  const said = goal.trim().replace(LEAD, '');
  return TO_SEE.test(said) && !CHANGE.test(THEN.exec(said)?.[1] ?? '');
}

/** "No" and "don't add it", and nothing else in the answer: you called it off. */
export const isNo = (answer: string): boolean =>
  /^(?:no(?:pe)?[,.]?\s*)?(?:no|nope|thanks|thank you|cancel(?: it| that)?|stop|never ?mind|forget it|leave it(?: as it is)?|keep it(?: as it is)?|skip it|(?:don'?t|do not)(?! know)(?: \w+){0,3})?[.!]?$/i.test(
    answer.trim().replace(/’/g, "'"),
  );

const sentence = (line: string): string => (/[.!?…]["')]?$/.test(line.trim()) ? line : `${line}.`);

export interface Claim {
  goal: string;
  /** What the AI said. */
  say: string;
  /** Something was kept since the request began. */
  kept: boolean;
  /** A button was left to you, or you said no to a question. */
  yours: boolean;
  /** It was told already that nothing was saved. */
  again: boolean;
}

/** How the request ends, or the line for the AI's log when it should look once more. */
export function endOf({ goal, say, kept, yours, again }: Claim): Ending | string {
  if (kept) return done(say);
  if (yours || asksToSee(goal)) return told(say);
  if (again) return stuck(`Nothing was saved. The AI said: "${say}"`);
  if (CHANGE.test(goal) || CHANGED.test(say)) return NOTHING_SAVED;
  return told(`${sentence(say)} Nothing was saved.`);
}
