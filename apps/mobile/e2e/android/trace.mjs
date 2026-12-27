import {
  APP,
  compile,
  drag,
  find,
  install,
  press,
  say,
  shell,
  start,
  tap,
  wait,
} from './phone.mjs';

/**
 * Says what the app does in the moments after a page is opened for the first time: the longest
 * parts of the work on each of its threads, as Android marks them, and where the processor was.
 * Usage: node trace.mjs <apk> [<way>]   (see frames.mjs for the ways)
 */
const [apk, way = 'verify'] = process.argv.slice(2);
/** Shorter parts than this say nothing about a stop. */
const LONG = 6;
const SECONDS = 3;

/** The marks of one trace as nested parts: thread, name, from and to in ms. */
function parts(text, pid) {
  const open = new Map();
  const found = [];
  for (const line of text.split('\n')) {
    const m =
      /^\s*(.+?)-(\d+)\s+\(\s*(\d+|-+)\).*?\s(\d+\.\d+): tracing_mark_write: ([BE])(?:\|(\d+))?(?:\|(.*))?$/.exec(
        line,
      );
    if (!m) continue;
    const [, comm, tid, , at, kind, owner, name] = m;
    if (kind === 'B' && Number(owner) !== pid) continue;
    const stack = open.get(tid) ?? [];
    open.set(tid, stack);
    if (kind === 'B')
      stack.push({ thread: `${comm.trim()}-${tid}`, name, from: at * 1000, deep: stack.length });
    else if (stack.length) {
      const part = stack.pop();
      found.push({ ...part, ms: at * 1000 - part.from });
    }
  }
  return found.sort((a, b) => a.from - b.from);
}

/** Down and up again, as frames.mjs does it. */
async function flick() {
  for (const [from, to] of [
    [0.65, 0.35],
    [0.35, 0.65],
  ]) {
    drag(from, to, 150);
    await wait(900);
  }
}

async function look(what, where) {
  const pid = Number(shell(`pidof ${APP}`));
  shell(`atrace -a ${APP} -b 65536 --async_start gfx view am dalvik res`);
  shell(
    `cd /data/local/tmp && (simpleperf record -p ${pid} -e cpu-clock -f 2000 -g --duration ${SECONDS} -o page.data > /dev/null 2>&1 &)`,
  );
  await wait(700);
  if (typeof where === 'function') await where();
  else press(where);
  await wait(SECONDS * 1000 + 1500);
  const all = parts(shell(`atrace -a ${APP} --async_stop gfx view am dalvik res`), pid);
  say(`\n## ${what}\n`);
  say(
    `${all.length} parts seen. Those of ${LONG} ms and more, in order, those inside others further in:\n`,
  );
  const first = all[0]?.from ?? 0;
  const threads = new Map();
  for (const p of all)
    if (p.ms >= LONG) threads.set(p.thread, [...(threads.get(p.thread) ?? []), p]);
  for (const [thread, list] of threads) {
    say(`${thread}:`);
    for (const p of list.slice(0, 60))
      say(
        `  ${(p.from - first).toFixed(0).padStart(5)} ${'  '.repeat(p.deep)}${p.name.slice(0, 110)}: ${p.ms.toFixed(1)}`,
      );
  }
  // Many short parts add up too.
  const sums = new Map();
  for (const p of all) {
    const key = `${p.thread} ${p.name.replace(/[\d.]+/g, '#').slice(0, 90)}`;
    const s = sums.get(key) ?? { n: 0, ms: 0 };
    sums.set(key, { n: s.n + 1, ms: s.ms + p.ms });
  }
  say('\nTogether the most:');
  for (const [key, s] of [...sums].sort((a, b) => b[1].ms - a[1].ms).slice(0, 25))
    say(`  ${s.ms.toFixed(0).padStart(5)} ms, ${s.n} times: ${key}`);
  const report = (args) =>
    shell(
      `cd /data/local/tmp && simpleperf report -i page.data ${args} 2>&1 | head -45 | cut -c1-190`,
    );
  say('\nWhere the processor was, by thread and file:');
  say(report('--sort comm,dso --percent-limit 1'));
  say('By what was running:');
  say(report('--sort comm,symbol --percent-limit 0.7'));
  say('With what called it:');
  say(report('--children --sort comm,symbol --percent-limit 6'));
}

shell('settings put global development_settings_enabled 1');
install(apk);
say(await compile(way));
start({ fresh: true });
await tap('welcome-survey-skip', 90);
await wait(12000);
await look('Settings, the first time', await find('open-settings'));
await wait(1000);
await look('Scrolling Settings, the first time', flick);
await look('Scrolling Settings, again', flick);
shell('input keyevent BACK');
await wait(1500);
await look('Settings, again', await find('open-settings'));
shell('input keyevent BACK');
await wait(1500);
await look('Transactions, the first time', await find('tab-transactions'));
