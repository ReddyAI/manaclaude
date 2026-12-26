import { execFileSync } from 'node:child_process';
import {
  APP,
  crashes,
  find,
  install,
  page,
  picture,
  press,
  running,
  say,
  shell,
  start,
  tap,
  wait,
} from './phone.mjs';

/**
 * Turns the lock on and tries to get past it, with the PIN and with the
 * emulator's own fingerprint reader. Usage: node lock.mjs <apk> [folder for the pictures]
 */
const [apk, pictures] = process.argv.slice(2);
const shot = (name) => pictures && picture(`${pictures}/${name}.png`);
const PIN = '2580';
const SCREEN_LOCK = '1111';

const there = (what) => page().some((n) => [n.id, n.name, n.text].includes(what));
async function comes(what, seconds) {
  const until = Date.now() + seconds * 1000;
  while (!there(what)) {
    if (Date.now() > until) return false;
    await wait(300);
  }
  return true;
}
async function gone(what, seconds = 20) {
  const until = Date.now() + seconds * 1000;
  while (there(what)) {
    if (Date.now() > until) throw new Error(`"${what}" is still on the screen.`);
    await wait(300);
  }
}
/** Further down the page. */
async function scrollTo(what) {
  for (let i = 0; i < 12 && !there(what); i += 1) {
    shell('input swipe 270 800 270 450 300');
    await wait(500);
  }
  return find(what, 2);
}
async function type(pin) {
  for (const digit of pin) {
    await tap(`pin-${digit}`);
    await wait(150);
  }
}
const emulator = (...args) => execFileSync('adb', ['emu', ...args]);
async function touch(id) {
  emulator('finger', 'touch', String(id));
  await wait(400);
  emulator('finger', 'remove');
  await wait(600);
}
async function leaveAndComeBack() {
  shell('input keyevent HOME');
  await wait(1500);
  shell(`am start -n ${APP}/.MainActivity > /dev/null`);
}

const enrolled = () => /"count":\s*[1-9]/.test(shell('dumpsys fingerprint'));

/** Android's own pages for a new finger: presses on, and touches the reader until it's done. */
async function enroll() {
  shell(`locksettings set-pin ${SCREEN_LOCK}`);
  shell('am start -a android.settings.FINGERPRINT_ENROLL > /dev/null');
  await wait(3000);
  for (let i = 0; i < 50 && !enrolled(); i += 1) {
    const now = page();
    const on = now.find((n) =>
      /^(I agree|Agree|More|Next|Continue|Start|Got it|Done|OK)$/i.test(n.text || n.name),
    );
    if (now.some((n) => n.id.endsWith('password_entry'))) {
      shell(`input text ${SCREEN_LOCK}`);
      shell('input keyevent ENTER');
    } else if (on) press(on);
    else await touch(1);
    await wait(600);
  }
  shot('finger-set-up');
  if (!enrolled()) say(names());
  shell('input keyevent HOME');
  return enrolled();
}

/** What is on the screen, for the log. */
const names = () =>
  page()
    .map((n) => [n.id, n.name, n.text].filter(Boolean).join(' | '))
    .filter(Boolean)
    .join('\n');

async function tryIt() {
  const finger = await enroll();
  say(finger ? 'A finger is set up on the phone' : "The phone didn't take a finger: the PIN alone");
  /** Past Android's window for the finger, to the PIN. */
  const toPin = async () => {
    if (finger && (await comes('Use PIN', 8))) await tap('Use PIN');
    await find('lock-title');
    await gone('Use PIN');
  };

  say(`Started in ${start({ fresh: true })} ms`);
  await tap('welcome-survey-skip', 90);
  await tap('open-settings');
  press(await scrollTo('settings-lock'));
  await tap('switch-lock');
  await find('pin-sheet');
  await type(PIN);
  shot('lock-choose');
  await tap('pin-next');
  await wait(600);
  await type(PIN);
  await gone('pin-sheet');
  await find('lock-change-pin');
  shot('lock-settings');
  say('A PIN is chosen');

  await leaveAndComeBack();
  await toPin();
  await type('1234');
  await find('Wrong PIN');
  shot('lock-wrong');
  await type(PIN);
  await gone('lock');
  await find('lock-change-pin');
  say('It asks after an absence. A wrong PIN stays out, the right one opens the page you were on');

  start();
  await toPin();
  shot('lock-start');
  await type(PIN);
  await gone('lock');
  await find('screen-dashboard');
  say('It asks when the app starts');

  if (!finger) return;
  await leaveAndComeBack();
  await find('Use PIN', 10);
  shot('lock-finger');
  await touch(2);
  await wait(1000);
  if (!there('Use PIN') && !there('lock')) throw new Error('Another finger opened it.');
  shot('lock-other-finger');
  await touch(1);
  await gone('lock');
  say("Another finger doesn't open it, yours does");
}

install(apk);
shell('logcat -b all -c');
try {
  await tryIt();
  if (!running() || crashes()) throw new Error('The app stopped.');
} catch (e) {
  shot('lock-trouble');
  say(`On the screen:\n${names()}\n${crashes() || shell('logcat -d -t 150')}`);
  throw e;
} finally {
  // The next script finds the phone as it was.
  shell(`locksettings clear --old ${SCREEN_LOCK} || true`);
}
