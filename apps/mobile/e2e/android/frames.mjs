import { countRefreshes } from '../../src/design/frames.ts';
import {
  APP,
  compile,
  drag,
  find,
  install,
  page,
  press,
  running,
  say,
  shell,
  size,
  slide,
  start,
  tap,
  wait,
} from './phone.mjs';

/**
 * Scrolls through the app and prints how its frames came out, next to those of
 * other builds and of Android's own Settings app.
 * Usage: node frames.mjs <name>=<apk>[:<way>] [...] [--rounds=3]
 * Several builds take turns, so that a busy computer slows all of them alike. The way is how far
 * Android has compiled the app: `verify` not at all, as after installing an APK by hand; `profile`
 * what its profile names, as after some nights; `speed` everything.
 */
const builds = process.argv
  .slice(2)
  .filter((a) => !a.startsWith('--'))
  .map((a) => /^([^=]+)=([^:]+)(?::(\w+))?$/.exec(a).slice(1))
  .map(([name, apk, way = 'verify']) => ({ name: `${name}, ${way}`, apk, way }));
const rounds = Number(/--rounds=(\d+)/.exec(process.argv.join(' '))?.[1] ?? 3);

const PHONE = 'com.android.settings';
/** One frame of a 120 Hz screen. The same yardstick for all, whatever rate Android gives them. */
const FRAME = 1000 / 120;
/** Nothing new on the screen for this long shows as a jerk, at 60 Hz too. */
const STOP = 25;

/** A flick of the thumb that glides on for about 0.8 seconds, or a hard one for about 1.7. */
function swipe(up, hard) {
  const [low, high] = hard ? [0.75, 0.25] : [0.65, 0.35];
  drag(up ? low : high, up ? high : low, hard ? 90 : 150);
}

/** The frames since the last look, from Android's own record. It holds the last 120 of each window. */
const seen = new Set();
function frames(app = APP) {
  const said = shell(`dumpsys gfxinfo ${app} framestats`);
  const found = [];
  let columns = null;
  for (const line of said.split('\n').map((l) => l.trim())) {
    if (line.startsWith('Flags,')) columns = line.split(',');
    else if (line.startsWith('---PROFILEDATA---')) continue;
    else if (columns && /^\d+(,-?\d+)+,?$/.test(line)) {
      const cells = line.split(',').map(Number);
      const at = (name) => cells[columns.indexOf(name)] / 1e6;
      const id = `${at('IntendedVsync')}/${at('FrameCompleted')}`;
      if (cells[columns.indexOf('Flags')] !== 0 || seen.has(id)) continue;
      seen.add(id);
      found.push({
        due: at('IntendedVsync'),
        done: at('FrameCompleted'),
        /** What Android gives this app between two frames: 8.3 ms at 120, 16.7 at 60. */
        interval: at('FrameInterval'),
        /** What the app's main thread did for it: touches, React Native's changes, layout, drawing. */
        main: at('SyncQueued') - at('HandleInputStart'),
        /** Waited for the main thread to be free. */
        waited: at('HandleInputStart') - at('IntendedVsync'),
        /** From handing it over until its picture was ready. Here the processor plays the graphics chip. */
        graphics: at('FrameCompleted') - at('SyncStart'),
        /** How long it could take and still be shown in time. */
        allowed: at('FrameDeadline') - at('IntendedVsync'),
      });
    }
  }
  return found.sort((a, b) => a.due - b.due);
}

/** Times between two pictures while something moves. Frames asked for further apart than this are a pause. */
const gaps = (look) =>
  look.flatMap((f, i) => {
    const before = look[i - 1];
    return before && f.due - before.due < 42 ? [Math.max(0, f.done - before.done)] : [];
  });

/** The refreshes of a 120 Hz screen without a new picture, as Status counts them on the phone. */
const refreshes = (looks) => {
  const each = looks.map((look) =>
    countRefreshes(
      look.map((f) => ({ at: f.due, took: f.done - f.due, allowed: f.allowed })),
      1000 / FRAME,
    ),
  );
  const all = sum(each.map((c) => c.all));
  return all === 0 ? 'none' : `${((100 * sum(each.map((c) => c.skipped))) / all).toFixed(1)}%`;
};

/** What the late pictures were waiting for: mostly the app itself, or mostly the graphics chip. */
const lateFor = (looks) => {
  const late = looks.flat().filter((f) => f.done - f.due > f.allowed);
  const graphics = late.filter((f) => f.graphics > f.main + f.waited).length;
  return `${late.length - graphics} / ${graphics}`;
};

const sum = (list) => list.reduce((a, b) => a + b, 0);
const part = (list, p) =>
  [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? NaN;
const ms = (n) => n.toFixed(1);
const share = (list, test) => `${Math.round((100 * list.filter(test).length) / list.length)}%`;

/** What was seen: for each page and build, the frames of each look. */
const results = new Map();
const note = (build, what, looks) =>
  results.set(`${what}|${build}`, [...(results.get(`${what}|${build}`) ?? []), ...looks]);

/** Up and down in turn. A long list also goes two at a time, so that new rows keep coming. */
async function scrolled(times, { app = APP, pause = 900, hard = false } = {}) {
  frames(app);
  const looks = [];
  for (let i = 0; i < times; i += 1) {
    swipe(hard ? i % 4 < 2 : i % 2 === 0, hard);
    await wait(pause);
    looks.push(frames(app));
  }
  return looks;
}

/** From tab to tab and back, where the build can do that: null where the page stays. */
async function swiped(times) {
  await tap('tab-index');
  await wait(1500);
  // Beside the title. Further down on Home a chart keeps the finger.
  const title = (await find('screen-dashboard-title')).y / size()[1];
  frames();
  const looks = [];
  for (let i = 0; i < times; i += 1) {
    const [from, to] = i % 8 < 4 ? [0.88, 0.12] : [0.12, 0.88];
    slide(from, to, 180, title);
    await wait(900);
    looks.push(frames());
    if (i === 0 && !page().some((n) => n.id === 'screen-transactions')) return null;
  }
  return looks;
}

/**
 * Up and down never cancel out exactly, and the button for Settings scrolls away with Home. Where a
 * flick was taken for a tap, another page may be open: then the app starts again.
 */
async function settingsButton() {
  for (let i = 0; i < 2; i += 1) {
    swipe(false, true);
    await wait(700);
  }
  try {
    return await find('open-settings', 5);
  } catch {
    say(`Home isn't there: ${onScreen()}`);
    start();
    await wait(8000);
    return find('open-settings');
  }
}
const onScreen = () =>
  page()
    .map((n) => n.id || n.name || n.text)
    .filter(Boolean)
    .join(' | ');

/** The frames from a tap until the page stands. */
const openings = new Map();
async function opened(build, what, where) {
  frames();
  press(where);
  await wait(1800);
  const look = frames();
  const key = `${what}|${build}`;
  openings.set(key, [...(openings.get(key) ?? []), look]);
}

const viewsMade = () => /Views:\s+(\d+)/.exec(shell(`dumpsys meminfo ${APP}`))?.[1];

async function measure(round) {
  for (const { name, apk, way } of builds) {
    install(apk);
    const state = await compile(way);
    if (round === 0) say(`${name}: ${state}`);
    start({ fresh: true });
    await tap('welcome-survey-skip', 90);
    await wait(4000);
    say(`${name}: started in ${start()} ms`);
    // Straight away, while the app still has its other pages to build. It never stands still here.
    await wait(1000);
    note(name, 'Home, in the first seconds', await scrolled(10, { pause: 350 }));
    await wait(6000);
    note(name, 'Home', await scrolled(10));
    const settings = await settingsButton();
    await wait(1000);
    if (round === 0) say(`${name}: ${viewsMade()} views built before Settings opens`);
    await opened(name, 'Settings, the first time', settings);
    await find('screen-settings');
    await wait(1500);
    // The first time down, some of its drawings are still new to the graphics chip.
    note(name, 'Settings, the first look', await scrolled(4));
    note(name, 'Settings', await scrolled(12));
    if (round === 0) {
      const views = /Total attached Views : (\d+)/.exec(shell(`dumpsys gfxinfo ${APP}`))?.[1];
      say(`${name}: ${views} views, ${page().length} of them named, on Settings`);
      const asked = shell('dumpsys window windows').match(
        /preferred(?:DisplayMode|RefreshRate)\w*=[\d.]+/g,
      );
      say(`${name}: asked for ${[...new Set(asked ?? ['nothing'])].join(', ')}`);
    }
    for (let again = 0; again < 2; again += 1) {
      shell('input keyevent BACK');
      await wait(1200);
      await opened(name, 'Settings, again', settings);
    }
    shell('input keyevent BACK');
    await wait(1000);
    await opened(name, 'Transactions, the first time', await find('tab-transactions'));
    await wait(1000);
    note(name, 'Transactions', await scrolled(12));
    note(name, 'Transactions, flying', await scrolled(12, { hard: true, pause: 800 }));
    const turned = await swiped(16);
    if (turned) note(name, 'Swiping from tab to tab', turned);
    else if (round === 0) say(`${name}: a swipe doesn't turn the page`);
    if (!running()) throw new Error(`${name} stopped.`);
  }
  shell(`am force-stop ${PHONE}`);
  shell('am start -W -a android.settings.SETTINGS');
  await wait(2500);
  note("Android's own", 'Settings', await scrolled(14, { app: PHONE }));
  shell('input keyevent HOME');
}

let trouble;
try {
  for (let round = 0; round < rounds; round += 1) await measure(round);
} catch (e) {
  // What was measured until then is printed all the same.
  trouble = e;
  say(`On the screen: ${onScreen()}`);
}

say(`
While something moves. Main: ms of work on the app's main thread for a frame. Graphics: until its
picture is ready, drawn by the processor here. Skipped: refreshes of the 120 Hz screen without a
new picture. A stop: nothing new for ${STOP} ms.
`);
say(
  '| Page | Build | Frames | Given 120 | Skipped | Late for app / graphics | Drawn a second | Stops in 10 s | Longest | Main, usual | 1 in 10 | 1 in 100 | Slowest | Main over 8.3 | Graphics, usual | 1 in 10 |',
);
say(`|${' --- |'.repeat(16)}`);
const inOrder = [...results].sort(([a], [b]) => a.localeCompare(b));
for (const [key, looks] of inOrder) {
  const all = looks.flat();
  const between = looks.flatMap(gaps);
  const main = all.map((f) => f.main);
  const graphics = all.map((f) => f.graphics);
  const stops = between.filter((g) => g > STOP).length;
  const cells = [
    ...key.split('|'),
    all.length,
    share(all, (f) => f.interval < FRAME * 1.2),
    refreshes(looks),
    lateFor(looks),
    ms((1000 * between.length) / sum(between)),
    ms((10_000 * stops) / sum(between)),
    ms(Math.max(...between)),
    ...[0.5, 0.9, 0.99].map((p) => ms(part(main, p))),
    ms(Math.max(...main)),
    share(main, (m) => m > FRAME),
    ...[0.5, 0.9].map((p) => ms(part(graphics, p))),
  ];
  say(`| ${cells.join(' | ')} |`);
}

say('\nOpening a page: the longest the app stood still, in ms, each time.\n');
say('| Page | Build | Stood still | Middle one |');
say('| --- | --- | --- | --- |');
for (const [key, looks] of [...openings].sort(([a], [b]) => a.localeCompare(b))) {
  const [what, build] = key.split('|');
  const longest = looks.map((l) => Math.max(0, ...l.map((f) => f.waited + f.main)));
  say(
    `| ${what} | ${build} | ${longest.map((n) => Math.round(n)).join(', ')} | ${Math.round(part(longest, 0.5))} |`,
  );
}
say('\nThe frames of each first opening, as waited+main+graphics:');
for (const [key, looks] of openings) {
  if (!key.includes('first')) continue;
  for (const look of looks) {
    const each = look.map((f) => [f.waited, f.main, f.graphics].map(Math.round).join('+'));
    say(`${key}: ${each.join(' ')}`);
  }
}
if (trouble) throw trouble;
