import { prepare, start } from './recognizer';
import type { Events, Problem, Running } from './types';

/** How long a pause can be before listening ends by itself. */
export const PAUSE = 3_000;
/** How long it waits for a first word. */
export const FIRST_WORD = 8_000;
/** How long the recognizer has for the last words once you are done. */
export const LAST_WORDS = 1_500;

export interface Speaking {
  /** You are done. The last words are still written down. */
  finish: () => void;
  /** Stops at once, with the words as they are. */
  cancel: () => void;
}

/** There is one microphone, so only one field listens at a time. */
let now: Speaking | null = null;

/** Stops listening, wherever that is. For when the text is sent, cleared or put away. */
export const stopSpeaking = (): void => now?.cancel();

/**
 * Listens until you pause for a while, `finish` or `cancel`. `names` are words
 * of yours to expect: shops, accounts, people.
 */
export function speak(names: string[], on: Events): Speaking {
  now?.cancel();
  let phase: 'starting' | 'listening' | 'ending' | 'over' = 'starting';
  let running: Running | null = null;
  let words = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const after = (ms: number, then: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(then, ms);
  };
  const end = (problem: Problem | null) => {
    if (phase === 'over') return;
    phase = 'over';
    clearTimeout(timer);
    if (now === me) now = null;
    on.end(words ? null : problem);
  };
  const quit = (problem: Problem | null) => {
    if (phase === 'over') return;
    running?.abort();
    end(problem);
  };
  const me: Speaking = {
    finish() {
      if (phase === 'starting') return quit(null);
      if (phase !== 'listening') return;
      phase = 'ending';
      running?.stop();
      after(LAST_WORDS, () => quit({ kind: 'silence' }));
    },
    cancel: () => quit(null),
  };
  now = me;
  const begin = () => {
    if (phase !== 'starting') return;
    phase = 'listening';
    on.start();
    after(FIRST_WORD, me.finish);
  };
  prepare().then(
    (got) => {
      if (phase === 'over') return;
      if ('kind' in got) return end(got);
      running = start(got, names, {
        start: begin,
        words(all) {
          if (phase === 'over' || all === words) return;
          begin();
          words = all;
          on.words(all);
          if (phase === 'listening') after(PAUSE, me.finish);
        },
        volume: (level) => phase === 'listening' && on.volume(level),
        end,
      });
    },
    (e) => end({ kind: 'failed', code: e instanceof Error ? e.message : String(e) }),
  );
  return me;
}
