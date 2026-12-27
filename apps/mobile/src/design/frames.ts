/**
 * How many of the screen's refreshes brought no new picture while something
 * moved. Status uses it for what the phone recorded, and e2e/android/frames.mjs
 * for the emulated one, so this file imports nothing.
 */

/** One picture, in ms on the phone's own clock. */
export interface Frame {
  /** When the screen's refresh called for it. */
  at: number;
  /** From then until it was ready. */
  took: number;
  /** How long it could take and still be shown in time. */
  allowed: number;
  page?: string;
}

export interface Refreshes {
  /** Refreshes while something moved, and those of them without a new picture. */
  all: number;
  skipped: number;
  /** The longest that one picture stayed, in ms, and where. */
  longestMs: number;
  longestOn?: string;
  /** The same for each page that is known by name. */
  pages: { page: string; all: number; skipped: number }[];
}

/** With nothing called for in this long, nothing moved: a pause between two swipes. */
export const PAUSE_MS = 42;

/** `rate`: how many times a second the screen can show a new picture. */
export function countRefreshes(frames: readonly Frame[], rate: number): Refreshes {
  const refresh = 1000 / rate;
  const pages = new Map<string, { page: string; all: number; skipped: number }>();
  const count: Refreshes = { all: 0, skipped: 0, longestMs: 0, pages: [] };
  let before: Frame | undefined;
  // How many refreshes after its own one the last picture was shown.
  let behind = 0;
  for (const frame of frames) {
    // Refreshes it came too late for. The clock isn't exact, so a hair over doesn't count.
    const late = Math.max(0, Math.ceil((frame.took - frame.allowed) / refresh - 0.05));
    const last = before;
    before = frame;
    const free = last ? last.at + Math.max(0, last.took - last.allowed) : 0;
    if (!last || frame.at - free > PAUSE_MS) {
      behind = late;
      continue;
    }
    const apart = Math.round((frame.at - last.at) / refresh);
    // A refresh shows one picture, so the ones after a late one wait in line.
    const step = Math.max(1, apart + late - behind);
    behind += step - apart;
    count.all += step;
    count.skipped += step - 1;
    if (step * refresh > count.longestMs) {
      count.longestMs = step * refresh;
      count.longestOn = frame.page;
    }
    if (frame.page === undefined) continue;
    const on = pages.get(frame.page) ?? { page: frame.page, all: 0, skipped: 0 };
    on.all += step;
    on.skipped += step - 1;
    pages.set(frame.page, on);
  }
  count.pages = [...pages.values()];
  return count;
}
