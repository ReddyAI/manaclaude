import { getBackendConfig, isBackendReady } from '../../data/backend/config';
import { errorText } from '../../data/backend/client';
import { haptic } from '../../design/haptics';
import { workWithAi } from './aiRun';
import { asMeant, isCashCommand } from './cashCommand';
import { addCash } from './cashRun';
import { act, settle } from './hands';
import { remember } from './memory';
import { changedSince, valuesNow } from './page';
import { placeNamed } from './places';
import { getAssistant, isAtWork, isOver, LEAVING_MS, patchAssistant, setAssistant } from './state';
import { LookAgain, stuck, unlessTouched, type Ending, type Talk } from './talk';

/**
 * Carries out what you ask by working the app in front of you. Adding cash and
 * opening a page need no AI. Everything else is worked out step by step by the
 * AI on your backend. One request runs at a time.
 */

/** You pressed Stop, or asked for something else. */
class Stopped extends Error {}

let current = 0;
let held = false;
let goOn: (() => void) | null = null;
let answered: ((text: string) => void) | null = null;
/** Takes the closing message away. */
let leave: ReturnType<typeof setTimeout> | null = null;

/** How long the closing message stays, in milliseconds: long enough to read it. */
const STAYS = 5_000;
const PER_WORD = 300;

const OPEN = /^(?:please\s+)?(?:open|show(?: me)?|go to|take me to)\s+(.+?)[.!]?$/i;

export function startAssistant(said: string): Promise<void> {
  stopAssistant();
  const goal = asMeant(said.trim());
  const id = current;
  setAssistant({
    phase: 'thinking',
    goal,
    line: 'Reading what you asked for',
    choices: [],
    low: false,
    pointer: null,
    leaving: false,
  });
  return carryOut(goal, talkFor(id)).then(
    (ending) => {
      if (current === id) end(ending);
    },
    (e: unknown) => {
      if (current === id && !(e instanceof Stopped))
        end(stuck(`Something went wrong. ${errorText(e)}`));
    },
  );
}

const ENDS_WITH = { done: 'confirm', told: 'selection', stuck: 'reject' } as const;

function end(ending: Ending): void {
  held = false;
  remember(getAssistant()?.goal ?? '', ending?.line ?? 'It was opened.');
  if (!ending) return setAssistant(null);
  haptic(ENDS_WITH[ending.phase]);
  patchAssistant({ ...ending, choices: [], pointer: null, low: false });
  // With a button on it, it waits for you.
  if (ending.trouble) return;
  const words = ending.line.split(/\s+/).length;
  leave = setTimeout(closeAssistant, Math.max(STAYS, words * PER_WORD));
}

function stay(): void {
  if (leave) clearTimeout(leave);
  leave = null;
}

/** You touched the closing message, so it stays until you close it. */
export function keepAssistant(): void {
  if (!isOver(getAssistant()?.phase ?? 'thinking')) return;
  stay();
  patchAssistant({ leaving: false });
}

/** Fades the closing message, then takes it away. */
export function closeAssistant(): void {
  if (!getAssistant()) return;
  stay();
  patchAssistant({ leaving: true });
  leave = setTimeout(stopAssistant, LEAVING_MS);
}

async function carryOut(goal: string, talk: Talk): Promise<Ending> {
  const named = OPEN.exec(goal.trim())?.[1];
  const place = named ? placeNamed(named) : undefined;
  if (place) return openPlace(place.id, place.names[0]!, talk);
  if (isCashCommand(goal)) return addCash(goal, talk);
  if (!isBackendReady(getBackendConfig()))
    return stuck(
      "This needs the AI on your backend, and this device isn't connected to one. Adding cash and opening a page work without it.",
    );
  return workWithAi(goal, talk);
}

async function openPlace(id: string, name: string, talk: Talk): Promise<Ending> {
  talk.say(`Opening ${name}`);
  for (;;) {
    const outcome = await unlessTouched(async () =>
      act({ do: 'open', place: id }, await settle(talk.checkpoint), talk.checkpoint),
    );
    // Being there says enough.
    if (outcome) return outcome.ok ? null : stuck(outcome.said);
  }
}

function talkFor(id: number): Talk {
  const stopped = () => current !== id;
  const unlessStopped = () => {
    if (stopped()) throw new Stopped();
  };
  /** Until you press Continue. */
  const wait = async () => {
    await new Promise<void>((resolve) => {
      goOn = resolve;
    });
    goOn = null;
    unlessStopped();
  };
  return {
    stopped,
    say: (line) => {
      if (!stopped() && !held) patchAssistant({ phase: 'acting', line });
    },
    checkpoint: async () => {
      unlessStopped();
      if (!held) return;
      const before = valuesNow();
      await wait();
      throw new LookAgain(changedSince(before));
    },
    ask: async (line, choices = []) => {
      unlessStopped();
      patchAssistant({ phase: 'asking', line, choices, low: false });
      haptic('selection');
      const text = await new Promise<string>((resolve) => {
        answered = resolve;
      });
      answered = null;
      unlessStopped();
      patchAssistant({ phase: 'thinking', line: 'Thanks. Going on', choices: [] });
      return text;
    },
    handOver: async (button) => {
      unlessStopped();
      patchAssistant({
        phase: 'yours',
        line: `"${button}" is yours to press. Press it if that is what you want, then Continue.`,
      });
      await wait();
    },
  };
}

/** Your touch while it works: it stops where it is, and the app is yours. */
export function pauseAssistant(): void {
  const state = getAssistant();
  if (!state || !isAtWork(state.phase)) return;
  held = true;
  haptic('selection');
  patchAssistant({ phase: 'paused', line: 'Paused. You can use the app yourself.', pointer: null });
}

export function resumeAssistant(): void {
  held = false;
  patchAssistant({ phase: 'thinking', line: 'Looking at the screen again' });
  goOn?.();
}

export function answerAssistant(text: string): void {
  const answer = text.trim();
  if (answer) answered?.(answer);
}

/** Ends whatever is running, and takes the bar away. What was saved stays. */
export function stopAssistant(): void {
  const state = getAssistant();
  stay();
  if (state && !isOver(state.phase))
    remember(state.goal, 'They stopped it before it was finished.');
  current += 1;
  held = false;
  goOn?.();
  answered?.('');
  goOn = null;
  answered = null;
  setAssistant(null);
}
