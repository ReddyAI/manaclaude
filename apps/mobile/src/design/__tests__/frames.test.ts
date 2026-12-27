import { countRefreshes, type Frame } from '../frames';

/** Invented timestamps of a 100 Hz screen, so that a refresh is 10 ms. */
const RATE = 100;
const frame = (at: number, took = 5, page?: string): Frame => ({ at, took, allowed: 10, page });
const every = (ms: number, times: number, from = 0): Frame[] =>
  Array.from({ length: times }, (_, i) => frame(from + i * ms));

it('counts none when each refresh has its picture', () => {
  expect(countRefreshes(every(10, 101), RATE)).toMatchObject({
    all: 100,
    skipped: 0,
    longestMs: 10,
  });
  expect(countRefreshes([], RATE)).toMatchObject({ all: 0, skipped: 0, longestMs: 0 });
  expect(countRefreshes([frame(0)], RATE)).toMatchObject({ all: 0, skipped: 0 });
});

it('counts the refreshes nobody drew for, though every picture was in time', () => {
  // Half the rate: every second refresh shows the same picture again.
  expect(countRefreshes(every(20, 51), RATE)).toMatchObject({
    all: 100,
    skipped: 50,
    longestMs: 20,
  });
  // About 100 pictures a second on a screen that shows 120: one in six is left out.
  const uneven = Array.from({ length: 361 }, (_, i) => i)
    .filter((i) => i % 6 !== 5)
    .map((i) => frame((i * 1000) / 120));
  expect(countRefreshes(uneven, 120)).toMatchObject({ all: 360, skipped: 60 });
});

it('counts a late picture once, not again for those that wait in line behind it', () => {
  // The third takes 35 ms: it misses two refreshes and a half, so three.
  const frames = every(10, 20);
  frames[2] = frame(20, 35);
  for (let i = 3; i < 20; i += 1) frames[i] = frame(i * 10, 35);
  expect(countRefreshes(frames, RATE)).toMatchObject({ skipped: 3, longestMs: 40 });
  // Always a little late, but one new picture at each refresh: nothing is missing.
  expect(
    countRefreshes(
      every(10, 50).map((f) => ({ ...f, took: 14 })),
      RATE,
    ).skipped,
  ).toBe(0);
  // A hair over is the clock.
  expect(countRefreshes([frame(0), frame(10, 10.2), frame(20)], RATE).skipped).toBe(0);
});

it('counts a stop of the app, and takes the time between two swipes for a pause', () => {
  // The picture due at 10 is ready after 510 ms. What comes then goes on from there.
  const stop = [frame(0), frame(10, 510), frame(520), frame(530)];
  expect(countRefreshes(stop, RATE)).toMatchObject({ skipped: 50, longestMs: 510 });
  // Nothing was called for in between.
  const swipes = [...every(10, 11), ...every(10, 11, 900)];
  expect(countRefreshes(swipes, RATE)).toMatchObject({ all: 20, skipped: 0 });
});

it('says on which page', () => {
  const frames = [
    ...[0, 10, 20, 30].map((at) => frame(at, 5, 'Home')),
    ...[40, 60, 100].map((at) => frame(at, 5, 'Settings')),
  ];
  expect(countRefreshes(frames, RATE)).toEqual({
    all: 10,
    skipped: 4,
    longestMs: 40,
    longestOn: 'Settings',
    pages: [
      { page: 'Home', all: 3, skipped: 0 },
      { page: 'Settings', all: 7, skipped: 4 },
    ],
  });
});
