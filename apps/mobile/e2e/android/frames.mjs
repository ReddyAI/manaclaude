import {
  APP,
  find,
  install,
  page,
  press,
  running,
  say,
  shell,
  size,
  start,
  tap,
  wait,
} from './phone.mjs';

/**
 * Scrolls through the app and prints how long its frames took.
 * Usage: node frames.mjs <name>=<apk> [<name>=<apk> ...] [--rounds=2]
 * Several builds take turns, so that a busy computer slows all of them alike.
 */
const builds = process.argv
  .slice(2)
  .filter((a) => !a.startsWith('--'))
  .map((a) => a.split('='));
const rounds = Number(/--rounds=(\d+)/.exec(process.argv.join(' '))?.[1] ?? 2);

const [width, height] = size();
const middle = Math.round(width / 2);
const fling = (up) => {
  const [from, to] = up ? [0.75, 0.25] : [0.25, 0.75];
  shell(
    `input swipe ${middle} ${Math.round(height * from)} ${middle} ${Math.round(height * to)} 90`,
  );
};

/** The frames since the last look, from Android's own record. It holds the last 120 of each window. */
const seen = new Set();
function frames() {
  const said = shell(`dumpsys gfxinfo ${APP} framestats`);
  const found = [];
  let columns = null;
  for (const line of said.split('\n').map((l) => l.trim())) {
    if (line.startsWith('Flags,')) columns = line.split(',');
    else if (line.startsWith('---PROFILEDATA---')) continue;
    else if (columns && /^\d+(,-?\d+)+,?$/.test(line)) {
      const cells = line.split(',').map(Number);
      const at = (name) => cells[columns.indexOf(name)];
      const id = `${at('IntendedVsync')}/${at('FrameCompleted')}`;
      if (at('Flags') !== 0 || seen.has(id)) continue;
      seen.add(id);
      found.push({
        /** What the app's main thread did for it: touches, React Native's changes, layout, drawing. */
        main: (at('SyncQueued') - at('HandleInputStart')) / 1e6,
        /** Waited for the main thread to be free. */
        waited: (at('HandleInputStart') - at('IntendedVsync')) / 1e6,
        /** Handing it to the graphics chip. */
        render: (at('SwapBuffers') - at('SyncStart')) / 1e6,
        interval: at('FrameInterval') / 1e6,
      });
    }
  }
  return found;
}

const sorted = (list) => [...list].sort((a, b) => a - b);
const part = (list, p) =>
  sorted(list)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? NaN;

const results = new Map();
function note(build, what, list) {
  const key = `${what}|${build}`;
  results.set(key, [...(results.get(key) ?? []), ...list]);
}

async function scrolled(times, pause = 700) {
  frames();
  const list = [];
  for (let i = 0; i < times; i += 1) {
    fling(i % 4 < 2);
    await wait(pause);
    list.push(...frames());
  }
  return list;
}

for (let round = 0; round < rounds; round += 1) {
  for (const [name, apk] of builds) {
    install(apk);
    shell(`cmd package compile -m speed-profile -f ${APP} > /dev/null`);
    start({ fresh: true });
    await tap('welcome-survey-skip', 90);
    await wait(4000);
    say(`${name}: started in ${start()} ms`);
    // Straight away, while the app is still building its other pages.
    await wait(1000);
    note(name, 'Home, in the first seconds', await scrolled(10, 450));
    await wait(6000);
    note(name, 'Home', await scrolled(12));
    const settings = await find('open-settings');
    await wait(1000);
    frames();
    press(settings);
    await wait(1500);
    note(name, 'Opening Settings', frames());
    await find('screen-settings');
    await wait(1500);
    note(name, 'Settings', await scrolled(16));
    if (round === 0) {
      const views = /Total attached Views : (\d+)/.exec(shell(`dumpsys gfxinfo ${APP}`))?.[1];
      say(`${name}: ${views} views, ${page().length} of them named, on Settings`);
      const asked = shell('dumpsys window windows').match(
        /preferred(?:DisplayMode|RefreshRate)\w*=[\d.]+/g,
      );
      say(`${name}: asked for ${[...new Set(asked ?? ['nothing'])].join(', ')}`);
    }
    shell('input keyevent BACK');
    await wait(1000);
    await tap('tab-transactions');
    await wait(1500);
    note(name, 'Transactions', await scrolled(16));
    if (!running()) throw new Error(`${name} stopped.`);
  }
}

say('\nMain thread per frame in ms; "late" is more than one frame of the screen.\n');
say('| Page | Build | Frames | Usual | 1 in 10 | 1 in 100 | Slowest | Late | Waited (1 in 100) |');
say('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [key, list] of [...results].sort(([a], [b]) => a.localeCompare(b))) {
  const [what, build] = key.split('|');
  const main = list.map((f) => f.main);
  const late = list.filter((f) => f.main + f.waited > f.interval).length;
  const ms = (n) => n.toFixed(1);
  say(
    `| ${what} | ${build} | ${list.length} | ${ms(part(main, 0.5))} | ${ms(part(main, 0.9))} | ${ms(part(main, 0.99))} | ${ms(Math.max(...main))} | ${late} | ${ms(
      part(
        list.map((f) => f.waited),
        0.99,
      ),
    )} |`,
  );
}
