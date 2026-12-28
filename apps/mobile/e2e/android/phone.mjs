import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

/** Drives the installed Android app on an emulator or a phone, through adb. */

export const APP = 'com.reddyai.manaclaude';

const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });
export const shell = (command) => adb('shell', command).toString();
export const say = (line) => void process.stdout.write(`${line}\n`);
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const install = (apk) => adb('install', '-r', '-g', apk);

/** Compiles the app one way, whatever Android did by itself, and says what came of it. */
export async function compile(way) {
  const mode = { verify: 'verify', profile: 'speed-profile', speed: 'speed' }[way];
  if (!mode) throw new Error(`"${way}" isn't a way to compile.`);
  // The app hands Android the profile it brings along when it is started, or asked to. Without one
  // in the APK there is only what Android itself noted.
  if (way === 'profile') {
    start();
    await wait(6000);
    const said = shell(
      `am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE ${APP}/androidx.profileinstaller.ProfileInstallReceiver`,
    );
    say(`Asked for its profile: ${/result=\S+/.exec(said)?.[0] ?? said.trim()}`);
    shell(`am force-stop ${APP}`);
  }
  const done = shell(`cmd package compile -m ${mode} -f ${APP}`).trim();
  const state = shell(`dumpsys package dexopt | grep -A 12 '\\[${APP}\\]' || true`);
  return `${done}, ${/\[status=[^\]]+\](?: \[reason=[^\]]+\])?/.exec(state)?.[0] ?? 'state unknown'}`;
}

/** Starts it from nothing. Gives how long Android waited for the first picture. */
export function start({ fresh = false } = {}) {
  shell(`am force-stop ${APP}`);
  if (fresh) shell(`pm clear ${APP}`);
  const said = shell(`am start -W -n ${APP}/.MainActivity`);
  return Number(/TotalTime: (\d+)/.exec(said)?.[1] ?? NaN);
}

export const running = () => shell(`pidof ${APP} || true`).trim() !== '';

/** What the app wrote when it crashed, if it did. */
export const crashes = () => shell('logcat -d -b crash').trim();

/** Everything on the screen that has a name, a testID or a text. */
export function page() {
  for (let tries = 0; ; tries += 1) {
    // While a window opens there is nothing to read. An older page must not be taken for it.
    const said = shell(
      'rm -f /sdcard/page.xml; uiautomator dump /sdcard/page.xml 2>&1; cat /sdcard/page.xml 2>&1 || true',
    );
    const nodes = [...said.matchAll(/<node [^>]*>/g)].map(([node]) => {
      const value = (name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '';
      const [x1, y1, x2, y2] = value('bounds').match(/\d+/g).map(Number);
      return {
        id: value('resource-id'),
        name: value('content-desc'),
        text: value('text'),
        x: Math.round((x1 + x2) / 2),
        y: Math.round((y1 + y2) / 2),
        left: x1,
        right: x2,
      };
    });
    if (nodes.length || tries === 4) return nodes;
  }
}

/** Waits for something by its testID, its label or its text. */
export async function find(what, seconds = 30) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const node = page().find((n) => [n.id, n.name, n.text].includes(what));
    if (node) return node;
    if (Date.now() > until) throw new Error(`"${what}" isn't on the screen.`);
    await wait(500);
  }
}

export const press = ({ x, y }) => shell(`input tap ${x} ${y}`);

export const tap = async (what, seconds) => press(await find(what, seconds));

export const size = () =>
  shell('wm size')
    .match(/(\d+)x(\d+)/)
    .slice(1)
    .map(Number);

/** Drags from one height to another, given as parts of the screen, in `ms`. */
export function drag(from, to, ms) {
  const [width, height] = size();
  const [y1, y2] = [from, to].map((y) => Math.round(height * y));
  shell(`input swipe ${Math.round(width / 2)} ${y1} ${Math.round(width / 2)} ${y2} ${ms}`);
}

/** The same sideways, at a height that is given as a part of the screen too. */
export function slide(from, to, ms, at = 0.6) {
  const [width, height] = size();
  const y = Math.round(height * at);
  shell(`input swipe ${Math.round(width * from)} ${y} ${Math.round(width * to)} ${y} ${ms}`);
}

export function picture(file) {
  writeFileSync(file, adb('exec-out', 'screencap', '-p'));
}

export const there = (what) => page().some((n) => [n.id, n.name, n.text].includes(what));

export async function comes(what, seconds) {
  const until = Date.now() + seconds * 1000;
  while (!there(what)) {
    if (Date.now() > until) return false;
    await wait(300);
  }
  return true;
}

export async function gone(what, seconds = 20) {
  const until = Date.now() + seconds * 1000;
  while (there(what)) {
    if (Date.now() > until) throw new Error(`"${what}" is still on the screen.`);
    await wait(300);
  }
}

/** Where something is once it has stopped moving: a sheet that slides in takes it along. */
export async function still(what, seconds = 10) {
  let before = await find(what, seconds);
  for (let tries = 0; tries < 10; tries += 1) {
    await wait(200);
    const now = await find(what, seconds);
    if (now.x === before.x && now.y === before.y) return now;
    before = now;
  }
  throw new Error(`"${what}" never stops moving.`);
}

/**
 * Further down the page or the sheet, until it is well above the bottom. Android also names
 * what lies under the button at the foot of a sheet, or under the keyboard, and a press there
 * would hit the button or write a letter.
 */
export async function scrollTo(what) {
  const [, height] = size();
  if (/mInputShown=true/.test(shell('dumpsys input_method'))) {
    // Back, which only puts the keyboard away.
    shell('input keyevent 4');
    await wait(800);
  }
  let before;
  for (let i = 0; i < 12; i += 1) {
    const node = page().find((n) => [n.id, n.name, n.text].includes(what));
    // One that stays where it is after a drag is as high as it gets.
    if (node && (node.y < height * 0.7 || node.y === before)) break;
    before = node?.y;
    drag(0.67, 0.37, 300);
    await wait(500);
  }
  return still(what, 2);
}

/** A PIN on the keys of the lock. */
export async function type(pin) {
  for (const digit of pin) {
    await tap(`pin-${digit}`);
    await wait(150);
  }
}

/** Turns the lock on, on its page in Settings. */
export async function turnOnLock(pin, shot = () => {}) {
  await tap('switch-lock');
  await find('pin-sheet');
  await type(pin);
  shot('lock-choose');
  await tap('pin-next');
  await wait(600);
  await type(pin);
  await gone('pin-sheet');
}

/** What is on the screen, for the log. */
export const names = () =>
  page()
    .map((n) => [n.id, n.name, n.text].filter(Boolean).join(' | '))
    .filter(Boolean)
    .join('\n');
