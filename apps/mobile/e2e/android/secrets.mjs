import { execFileSync, spawn } from 'node:child_process';
import { authenticator } from '../harness/authenticator.ts';
import { ask, startBackend, TOKEN, URL_ON_PHONE } from './backend.mjs';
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
  still,
  tap,
  there,
  turnOnLock,
  type,
  wait,
} from './phone.mjs';

/**
 * What only a phone can show: a gift card's PIN sealed with the phone's own
 * AES and Keystore and read again after the app's data was lost, no screenshot
 * while it shows, and two-step sign-in with the token in the phone's secure
 * storage. With a Worker on this computer.
 * Usage: node secrets.mjs <apk> [folder for the pictures]
 */
const [apk, pictures] = process.argv.slice(2);
const LOCK = '2580';
const CARD = 'pass_invented_card';
const CARD_PIN = '40731962';

const must = (yes, what) => {
  if (!yes) throw new Error(what);
};

/** How much of the picture somebody else could take is black, from 0 to 1. */
function blackness() {
  const raw = execFileSync('adb', ['exec-out', 'screencap'], { maxBuffer: 64 * 1024 * 1024 });
  const [width, height] = [raw.readUInt32LE(0), raw.readUInt32LE(4)];
  const pixels = raw.subarray(raw.length - width * height * 4);
  let black = 0;
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] === 0) black += 1;
  return black / (width * height);
}
/** Takes the picture, and says whether Android left it black. */
function shot(name, secret = false) {
  if (pictures) picture(`${pictures}/${name}.png`);
  const black = blackness();
  say(`${name}: ${Math.round(black * 100)}% black`);
  must(
    black > 0.8 === secret,
    secret ? `A picture of ${name} shows it.` : `No picture of ${name} can be taken.`,
  );
}

async function write(where, text) {
  await tap(where);
  await wait(500);
  shell(`input text '${text}'`);
  await wait(500);
}
const go = (path) =>
  shell(`am start -W -a android.intent.action.VIEW -d 'passbook://${path}' ${APP}`);

/** A fresh app on the backend, with the lock on. */
async function setUp() {
  start({ fresh: true });
  await tap('welcome-survey-skip', 90);
  await tap('open-settings');
  press(await scrollTo('settings-lock'));
  await turnOnLock(LOCK);
  await find('lock-change-pin');
  go('settings/backend');
  await write('backend-url', URL_ON_PHONE);
  await write('backend-token', TOKEN);
  press(await scrollTo('backend-save'));
}
const connected = () => find('Connected. Loading your data.', 60);

/**
 * A gift card on the backend. It has to be there before the app connects: once
 * connected the app has read its list of cards, and wouldn't know this one.
 */
async function putCard() {
  const { status } = await ask('PUT', `/v1/passes/${CARD}`, {
    body: {
      kind: 'gift_card',
      name: 'Invented Market',
      merchant: null,
      currency: 'USD',
      startingBalance: 5000,
      entries: [],
      code: null,
      codeFormat: 'none',
      expiresOn: null,
      notes: null,
      archived: false,
    },
  });
  must(status === 201, `The backend didn't take the card: ${status}`);
}

/** Only here: what closes the sheet? */
async function look() {
  const at = (n) => n && `${n.id} x ${n.left}-${n.right}, middle ${n.x},${n.y}, holds ${n.text.length}`;
  const state = (label) => {
    const nodes = page();
    const by = (id) => at(nodes.find((n) => n.id === id)) ?? `${id}: gone`;
    say(`[${label}] ${['pass-sheet', 'pass-name', 'pass-pin', 'pass-save'].map(by).join(' ; ')}`);
    say(
      `   ${shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -3; dumpsys input_method | grep -E 'mInputShown|mServedView' | head -3").replace(/\s+/g, ' ')}`,
    );
  };
  const burst = (label, count) =>
    spawn('adb', [
      'shell',
      `for i in $(seq 1 ${count}); do screencap -p /sdcard/${label}-$i.png; done`,
    ]);
  const fetchBurst = (label, count) => {
    for (let i = 1; i <= count; i += 1)
      try {
        execFileSync('adb', ['pull', `/sdcard/${label}-${i}.png`, `${pictures}/${label}-${i}.png`]);
      } catch {
        say(`no picture ${label}-${i}`);
      }
  };
  say(shell('wm size; wm density; settings get secure show_ime_with_hard_keyboard').replace(/\n/g, ' '));
  const open = async () => {
    if (!there('pass-sheet')) press(await scrollTo('pass-edit'));
    await find('pass-sheet');
    await wait(3000);
  };

  await open();
  state('A sheet open for 3 s');
  picture(`${pictures}/A-open.png`);
  const field = await scrollTo('pass-pin');
  state(`A found the field, pressing ${field.x},${field.y}`);
  picture(`${pictures}/A-field.png`);
  const shots = burst('A-press', 10);
  await wait(300);
  press(field);
  await new Promise((r) => shots.on('close', r));
  fetchBurst('A-press', 10);
  state('A pressed');
  for (const digit of '4073') {
    shell(`input text ${digit}`);
    await wait(300);
    state(`A typed ${digit}`);
  }
  picture(`${pictures}/A-typed.png`);

  await open();
  const again = await scrollTo('pass-pin');
  press(again);
  await wait(3000);
  state('B pressed, 3 s later');
  const typing = burst('B-text', 8);
  await wait(300);
  shell(`input text ${CARD_PIN}`);
  await new Promise((r) => typing.on('close', r));
  fetchBurst('B-text', 8);
  state('B typed it all');
  say(shell('logcat -d -v time | grep -iE "reddyai|ReactNative|ImeTracker|InputDispatcher|ActivityTaskManager" | tail -60'));
}

async function giftCard() {
  go(`passes/${CARD}`);
  await look();
  if (there('pass-sheet')) {
    shell('input keyevent 4');
    await wait(1000);
    if (there('pass-sheet')) shell('input keyevent 4');
    await wait(1000);
  }
  press(await scrollTo('pass-edit'));
  await find('pass-sheet');
  const field = await scrollTo('pass-pin');
  press(field);
  await wait(500);
  shell(`input text ${CARD_PIN}`);
  await wait(800);
  if (pictures) picture(`${pictures}/card-pin-typed.png`);
  // A press that missed the field may have closed the sheet, and nothing was typed.
  const typed = (await find('pass-pin', 5)).text;
  must(typed.length === CARD_PIN.length, `The field holds ${typed.length} characters of the PIN.`);
  must(!typed.includes(CARD_PIN), 'The field shows the PIN.');
  press(await still('pass-save'));
  await find('recovery-new');
  await wait(800);
  const code = (await find('recovery-code')).name;
  must(/^[A-HJ-NP-Z]{28}$/.test(code.replace(/[^A-Z]/g, '')), 'The recovery code looks wrong.');
  shot('recovery-code', true);
  await tap('recovery-kept');
  await gone('pass-sheet');
  await wait(1500);
  shot('card-with-a-pin');
  const { body } = await ask('GET', '/v1/passes');
  const saved = body.passes.find((p) => p.id === CARD);
  must(/^1\.[0-9a-f]{8}\./.test(saved.sealedPin ?? ''), 'The backend got no sealed PIN.');
  must(!JSON.stringify(body).includes(CARD_PIN), 'The backend got the PIN itself.');
  say('A PIN is sealed on the phone, and the backend holds only that');

  await show();
  shot('pin-shown', true);
  await wait(31_000);
  must(!there(CARD_PIN), 'The PIN still shows after 30 seconds.');
  shot('pin-hidden-again');
  say('It shows after the PIN of the app, in no picture, and hides again by itself');
  return code;
}

/** Presses Show and gives the lock its PIN. */
async function show(before = async () => {}) {
  press(await scrollTo('pass-pin-show'));
  await find('lock-title');
  must(!there(CARD_PIN), 'The PIN shows before the lock was answered.');
  await type(LOCK);
  await before();
  await find(CARD_PIN);
}

async function twoSteps() {
  go('settings/two-step');
  await tap('switch-two-step', 40);
  await find('lock-title');
  await type(LOCK);
  await find('two-step-qr');
  await wait(800);
  shot('two-step-key', true);
  await tap('two-step-open-app');
  if (!(await comes('two-step-key-note', 10))) {
    say(`An app of this phone took the key:\n${names()}`);
    shell(`am start -n ${APP}/.MainActivity > /dev/null`);
    await find('two-step-key');
  }
  const key = (await scrollTo('two-step-key')).name;
  const nextCode = authenticator(key);
  press(await scrollTo('two-step-code'));
  await wait(500);
  shell(`input text ${await nextCode()}`);
  await tap('two-step-go');
  await find('two-step-codes');
  shot('two-step-backup-codes', true);
  await tap('two-step-codes-kept');
  await find('two-step-devices');
  await wait(800);
  shot('two-step-on');
  must((await ask('GET', '/v1/dataset')).status === 403, 'The API token still opens the backend.');

  start();
  await find('lock-title');
  await type(LOCK);
  await find('screen-dashboard');
  await wait(5000);
  must(!there('backend-error'), 'The phone that turned it on is asked for a code.');
  say('Two-step sign-in is on, and this phone goes on without a code');

  // Another device signs this phone out.
  const other = await ask('POST', '/v1/two-step/connect', {
    body: { code: await nextCode(), deviceName: 'Another phone' },
  });
  const { token } = other.body;
  const { devices } = (await ask('GET', '/v1/two-step', { token })).body;
  say(`The phone calls itself "${devices.find((d) => !d.current).name}"`);
  const phone = devices.find((d) => !d.current).id;
  await ask('DELETE', `/v1/two-step/devices/${phone}`, { token });
  start();
  await find('lock-title');
  await type(LOCK);
  await tap('backend-needs-code', 40);
  await find('two-step-code');
  shot('two-step-signed-out');
  press(await scrollTo('two-step-code'));
  await wait(500);
  shell(`input text ${await nextCode()}`);
  press(await scrollTo('backend-save'));
  await connected();
  await gone('backend-error');
  say('Signed out from another device it asks for a code, and takes one');
  return nextCode;
}

const stop = await startBackend();
install(apk);
shell('logcat -b all -c');
try {
  await putCard();
  await setUp();
  await connected();
  const code = await giftCard();
  const nextCode = await twoSteps();

  // The phone is lost, or the app's data is: everything starts over on a new one.
  await setUp();
  await write('two-step-code', await nextCode());
  press(await scrollTo('backend-save'));
  await connected();
  go(`passes/${CARD}`);
  await show(async () => {
    await find('recovery-type');
    await write('recovery-typed', code.replace(/[^A-Z]/g, ''));
    await tap('recovery-check');
  });
  say('On a new phone the recovery code opens the PIN');
  if (!running() || crashes()) throw new Error('The app stopped.');
} catch (e) {
  if (pictures) picture(`${pictures}/secrets-trouble.png`);
  say(`On the screen:\n${names()}\n${crashes() || shell('logcat -d -t 150')}`);
  throw e;
} finally {
  stop();
}
