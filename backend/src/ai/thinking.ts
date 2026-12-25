import { THINKING_LEVELS, type ThinkingLevel } from '@manaclaude/shared';

/** What a model thinks counts as output, so it gets this much room (in tokens) on top of the answer's. */
const ROOM: Record<ThinkingLevel, number> = {
  low: 4_000,
  medium: 10_000,
  high: 20_000,
  xhigh: 32_000,
  max: 60_000,
};

export const roomFor = (answer: number, level: ThinkingLevel | null): number =>
  answer + ROOM[level ?? 'low'];

/** The model doesn't take the level it was asked for, or takes none at all. */
export class LevelRefused extends Error {
  constructor(readonly takesNone = false) {
    super('The model does not take this level of thinking.');
    this.name = 'LevelRefused';
  }
}

/** Levels a model turned down, so they aren't tried on it again while this Worker instance lives. */
const turnedDown = new Map<string, Set<ThinkingLevel>>();

/**
 * Sends a request with the wanted level, or with the next lower one the model
 * takes. Few services say up front which levels a model has, and they differ
 * from model to model. When it takes none of them it decides by itself.
 */
export async function withThinking<T>(
  model: string,
  wanted: ThinkingLevel | null,
  send: (level: ThinkingLevel | null) => Promise<T>,
): Promise<T> {
  const no = turnedDown.get(model) ?? new Set<ThinkingLevel>();
  const from = wanted === null ? -1 : THINKING_LEVELS.indexOf(wanted);
  for (let i = from; i >= 0; i -= 1) {
    const level = THINKING_LEVELS[i]!;
    if (no.has(level)) continue;
    try {
      return await send(level);
    } catch (e) {
      if (!(e instanceof LevelRefused)) throw e;
      for (const l of e.takesNone ? THINKING_LEVELS : [level]) no.add(l);
      turnedDown.set(model, no);
    }
  }
  return send(null);
}
