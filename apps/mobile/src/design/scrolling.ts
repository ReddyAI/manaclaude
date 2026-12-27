import { requireOptionalNativeModule } from 'expo';
import { countRefreshes, type Frame, type Refreshes } from './frames';

/** `modules/smoothness`, in the Android app only. */
interface Smoothness {
  /** Milliseconds since something in the app's window last moved. */
  stillFor(): number;
  screenRate(): ScreenRate | null;
  /** false where Android doesn't measure frames well enough (before version 12). */
  startCounting(): Promise<boolean>;
  /** Those since the last time, or null while it isn't counting. */
  takeFrames(): [at: number, took: number, allowed: number, page: string][] | null;
  stopCounting(): Promise<void>;
  /** Whether Android has compiled this version ahead of time. Null where it doesn't say. */
  compiledAhead(): Promise<boolean | null>;
  /** What the page is called that is open now. */
  onPage(name: string): void;
}

/** How many times a second the screen draws the app, now and at most. */
export interface ScreenRate {
  now: number;
  top: number;
}

export const smoothness = () => requireOptionalNativeModule<Smoothness>('Smoothness');

let frames: Frame[] = [];

/** Starts at nothing. false where the phone can't. */
export async function startCounting(): Promise<boolean> {
  frames = [];
  return (await smoothness()?.startCounting()) ?? false;
}

/** The refreshes since counting began, on whichever page. Null while it is off. */
export function counted(): Refreshes | null {
  const phone = smoothness();
  const more = phone?.takeFrames();
  if (!more) return null;
  for (const [at, took, allowed, page] of more)
    frames.push({ at, took, allowed, page: page || undefined });
  return countRefreshes(frames, phone?.screenRate()?.top ?? 60);
}

/** A list that slows down can stand still for a few frames between two steps. */
const STILL_MS = 300;

/**
 * Runs `work` after `ms`, and not while something scrolls. Building or redrawing
 * a page takes longer than a frame, so in the middle of a scroll it shows as a
 * jump. Gives a function that calls it off.
 */
export function whenStill(work: () => void, ms: number): () => void {
  const phone = smoothness();
  let timer = setTimeout(function look() {
    const wait = STILL_MS - (phone?.stillFor() ?? STILL_MS);
    if (wait > 0) timer = setTimeout(look, wait);
    else work();
  }, ms);
  return () => clearTimeout(timer);
}
