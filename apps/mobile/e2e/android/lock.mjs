import { execFileSync } from 'node:child_process';
import {
  APP,
  comes,
  crashes,
  find,
  gone,
  install,
  names,
  page,
  picture,
  press,
  running,
  say,
  scrollTo,
  shell,
  start,
  tap,
  there,
  turnOnLock,
  type,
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
/** LockLayer.tsx says this. */
const ADDED = 'A finger was added to this phone. Type your PIN once, then fingers open it again.';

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

const enrolled = () => Number(/"count":\s*(\d+)/.exec(shell('dumpsys fingerprint'))?.[1] ?? 0);

/** Android's own pages for a new finger: presses on, and touches the reader until it's done. */
async function enroll(finger) {
  const before = enrolled();
  if (before === 0) shell(`locksettings set-pin ${SCREEN_LOCK}`);
  // The page that said the last finger was added would only come back to the front.
  shell('am force-stop com.android.settings');
  shell('am start -a android.settings.FINGERPRINT_ENROLL > /dev/null');
  const did = [];
  await wait(3000);
  for (let i = 0; i < 50 && enrolled() === before; i += 1) {
    const now = page();
    const on = now.find((n) =>
      /^(I agree|Agree|More|Next|Continue|Start|Got it|Done|OK)$/i.test(n.text || n.name),
    );
    if (now.some((n) => n.id.endsWith('password_entry'))) {
      shell(`input text ${SCREEN_LOCK}`);
      shell('input keyevent ENTER');
      did.push('the PIN');
    } else if (on) {
      press(on);
      did.push(on.text || on.name);
    } else {
      await touch(finger);
      did.push('a touch');
    }
    await wait(600);
  }
  const done = enrolled() > before;
  shot(`finger-${finger}-set-up`);
  if (!done) say(`${did.join(', ')}\n${names()}`);
  shell('input keyevent HOME');
  return done;
}

/** How long keeping or checking a PIN took: LockModule.kt writes it down. */
const timed = () =>
  shell('logcat -d -s PassbookLock:I')
    .split('\n')
    .flatMap((line) => /\d+ rounds took \d+ ms/.exec(line) ?? []);

async function tryIt() {
  const finger = await enroll(1);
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
  await turnOnLock(PIN, shot);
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
  say(`How long a PIN takes: ${timed().join(', ')}`);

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

  // Somebody who knows the phone's own PIN adds a finger, which Android then takes everywhere.
  if (!(await enroll(2))) throw new Error("The phone didn't take a second finger.");
  shell(`am start -n ${APP}/.MainActivity > /dev/null`);
  await find('lock-title');
  await find(ADDED);
  shot('lock-finger-added');
  for (const id of [2, 1]) {
    await tap('pin-finger');
    await wait(1000);
    await touch(id);
    if (there('Use PIN') || !there('lock')) throw new Error('A finger counts before the PIN.');
  }
  await type(PIN);
  await gone('lock');
  await wait(3000);
  await leaveAndComeBack();
  await find('Use PIN', 10);
  await touch(1);
  await gone('lock');
  say('After a finger is added the PIN comes first, and then fingers open it again');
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
