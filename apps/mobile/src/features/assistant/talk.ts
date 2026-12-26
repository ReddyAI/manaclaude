import type { AiTrouble } from '@manaclaude/shared';
import type { Checkpoint } from './hands';
import type { Change } from './page';

/** What a request needs to talk to you while it is carried out. */
export interface Talk {
  checkpoint: Checkpoint;
  /** You pressed Stop. */
  stopped: () => boolean;
  /** Shows what it is doing. */
  say: (line: string) => void;
  /** Stops and waits for your answer. */
  ask: (line: string, choices?: readonly string[]) => Promise<string>;
  /** Stops until you have pressed the button that is yours, or go on without. */
  handOver: (button: string) => Promise<void>;
}

/** How a request ended. Null when there is nothing left to say. */
export type Ending = {
  phase: 'done' | 'told' | 'stuck';
  line: string;
  /** What the bar has a button for. */
  trouble?: AiTrouble;
} | null;

/** Something was saved. */
export const done = (line: string): Ending => ({ phase: 'done', line });
/** Nothing was, and that is fine: an answer, or something you called off. */
export const told = (line: string): Ending => ({ phase: 'told', line });
export const stuck = (line: string, trouble?: AiTrouble): Ending => ({
  phase: 'stuck',
  line,
  trouble,
});

/** The app was yours for a moment, so what was read before may no longer be there. */
export class LookAgain extends Error {
  constructor(
    /** What you changed on the page yourself. It stays that way. */
    public changes: readonly Change[],
  ) {
    super('Paused');
  }
}

/** Runs one look at the page and what follows from it, or says what you changed when you stepped in. */
export async function unlessTouched<T>(
  look: () => Promise<T>,
  touched: (changes: readonly Change[]) => void = () => {},
): Promise<T | undefined> {
  try {
    return await look();
  } catch (e) {
    if (!(e instanceof LookAgain)) throw e;
    touched(e.changes);
    return undefined;
  }
}
