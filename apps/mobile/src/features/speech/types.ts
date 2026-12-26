/** Why nothing was written down. */
export type Problem =
  /** The microphone isn't allowed. `forGood`: only the settings can change that. */
  | { kind: 'refused'; forGood: boolean }
  /** The offline pack for the language isn't on the device yet. */
  | { kind: 'pack'; lang: string }
  /** The device can't do it without the internet. `why`: what its recognizers said. */
  | { kind: 'unsupported'; why?: string }
  | { kind: 'silence' }
  /** Something else is listening. */
  | { kind: 'busy' }
  /** `code` is what the recognizer gave as the reason. */
  | { kind: 'failed'; code: string };

/** What to listen with. */
export interface Target {
  lang: string;
  /** The Android app that does it, when the phone has no offline recognizer of its own. */
  service?: string;
}

export interface Events {
  /** It can hear you from now on. */
  start: () => void;
  /** All that was said up to now. The end of it can still change. */
  words: (all: string) => void;
  /** How loud it is, from 0 to 1. */
  volume: (level: number) => void;
  /** Once, after everything else. */
  end: (problem: Problem | null) => void;
}

export interface Running {
  /** Ends it once the last words are written down. */
  stop: () => void;
  /** Ends it at once. No events follow. */
  abort: () => void;
}
