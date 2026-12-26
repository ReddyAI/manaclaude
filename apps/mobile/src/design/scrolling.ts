import { requireOptionalNativeModule } from 'expo';

/** `modules/smoothness`, in the Android app only. */
interface Smoothness {
  /** Milliseconds since something in the app's window last moved. */
  stillFor(): number;
  screenRate(): ScreenRate | null;
  /** false where Android doesn't measure frames well enough (before version 12). */
  startCounting(): Promise<boolean>;
  counted(): FrameCount | null;
  stopCounting(): Promise<void>;
}

/** How many times a second the screen draws the app, now and at most. */
export interface ScreenRate {
  now: number;
  top: number;
}

/** The frames drawn while something scrolled. */
export interface FrameCount {
  frames: number;
  seconds: number;
  /** Frames that weren't ready when the screen needed them. */
  late: number;
  slowestMs: number;
}

export const smoothness = () => requireOptionalNativeModule<Smoothness>('Smoothness');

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
