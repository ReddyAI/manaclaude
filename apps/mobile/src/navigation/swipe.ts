/** How a swipe between the tabs moves and when it turns the page. Pages are counted from 0 on the left. */

/** Slower than this, in pages a second, a finger is letting go and not flicking. About 400 dp a second. */
const FLICK = 1.1;
/** The page lands within these times, in ms, as fast as the finger was where that fits. */
const LAND_MS = { least: 140, most: 280 };

/** The part of a page that the finger has pulled in, from 0 to 1. `step` is 1 for the page on the right. */
export function pulled(moved: number, width: number, step: number): number {
  'worklet';
  if (width <= 0) return 0;
  return Math.min(1, Math.max(0, (-moved * step) / width));
}

/** Whether it goes on to the next page when the finger lifts. `speed` is in pages a second, towards it. */
export function turns(part: number, speed: number): boolean {
  'worklet';
  if (speed > FLICK) return true;
  return part > 0.5 && speed > -FLICK;
}

export function landingMs(rest: number, speed: number): number {
  'worklet';
  // An animation that slows down like a cube starts three times as fast as it goes on average.
  const same = (3000 * rest) / Math.max(Math.abs(speed), 0.01);
  return Math.min(LAND_MS.most, Math.max(LAND_MS.least, same));
}
