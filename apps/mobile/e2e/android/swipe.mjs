import { find, page, say, shell, size, slide, tap, wait } from './phone.mjs';

/** Turns from tab to tab with the finger, and tries the places where that must not happen. */

const ROW = ['dashboard', 'transactions', 'budgets', 'recurring', 'accounts'];
const PAGES = [...ROW, 'settings'].map((name) => `screen-${name}`);
const pages = () => page().filter((n) => PAGES.includes(n.id));
/** Where the finger was last, as a part of the screen's height. */
let height = 0;

/** Swipes to the page on the right, or back to the one on the left, at a height or beside the title. */
async function swipe(way, at) {
  // On Home a chart fills most of the page, and that one keeps the finger. The button is beside the title.
  height = at ?? (await find('currency-chip')).y / size()[1];
  // Well past the middle: the speed that Android tells of here is not to be relied on.
  if (way === 'on') slide(0.88, 0.12, 180, height);
  else slide(0.12, 0.88, 180, height);
}

/** Waits for the page the swipe should have ended on, and that no other one is left beside it. */
async function stands(name, after) {
  for (let i = 0; i < 8; i += 1) {
    await wait(400);
    const there = pages().map((n) => n.id);
    if (there.length === 1 && there[0] === `screen-${name}`) return;
  }
  // What the finger was on may have taken the swipe for itself.
  const y = size()[1] * height;
  const touched = page().filter((n) => Math.abs(n.y - y) < 60);
  say(`Where the finger was: ${touched.map((n) => n.id || n.name || n.text).join(' | ')}`);
  const there = pages().map((n) => n.id);
  throw new Error(`${after}: ${there.join(' and ') || 'nothing'} in place of screen-${name}.`);
}

/**
 * What scrolls sideways itself keeps the finger, also a quick one. There it and the
 * page can both begin on the same report of where the finger is.
 */
async function keeps(name, what, at) {
  height = at;
  const turned = [];
  for (const ms of [180, 110, 70, 50])
    for (const [from, to] of [
      [0.88, 0.12],
      [0.12, 0.88],
    ]) {
      slide(from, to, ms, at);
      try {
        await stands(name, `Swiped on ${what}`);
      } catch {
        turned.push(`${from < to ? 'back' : 'on'} in ${ms} ms`);
        await tap(name === 'dashboard' ? 'tab-index' : `tab-${name}`);
        await stands(name, name);
      }
    }
  if (turned.length) throw new Error(`On ${what} the page turned: ${turned.join(', ')}.`);
}

export async function trySwipes() {
  await tap('tab-index');
  await stands('dashboard', 'Home');
  for (const name of ROW.slice(1)) {
    await swipe('on');
    await stands(name, 'Swiped on');
  }
  await swipe('on');
  await stands('accounts', 'Swiped on from the last page');
  for (const name of ROW.slice(0, -1).reverse()) {
    await swipe('back');
    await stands(name, 'Swiped back');
  }
  await swipe('back');
  await stands('dashboard', 'Swiped back from the first page');
  say('Swiping goes through the five tabs and back, and stops at both ends');

  // Over the list too, and there the finger holds still halfway: both pages are there, side by side.
  await tap('tab-transactions');
  await stands('transactions', 'Transactions');
  await swipe('on', 0.6);
  await stands('budgets', 'Swiped over the list');
  await swipe('back', 0.6);
  await stands('transactions', 'Swiped back');
  const [width, tall] = size();
  const at = (part) => Math.round(width * part);
  const touch = (what, part) =>
    shell(`input motionevent ${what} ${at(part)} ${Math.round(tall * 0.6)}`);
  touch('DOWN', 0.8);
  for (let part = 0.75; part >= 0.45; part -= 0.05) touch('MOVE', part);
  await wait(400);
  const held = pages();
  say(`Held: ${held.map((n) => `${n.id} from ${n.left} to ${n.right}`).join(', ')}`);
  for (let part = 0.5; part <= 0.8; part += 0.05) touch('MOVE', part);
  touch('UP', 0.8);
  const [left, right] = ['screen-transactions', 'screen-budgets'].map((id) =>
    held.find((n) => n.id === id),
  );
  if (!left || !right || left.right > width * 0.8 || Math.abs(left.right - right.left) > 2)
    throw new Error('The two pages are not side by side under the finger.');
  await stands('transactions', 'Slid back');
  say('The page follows the finger with the next one beside it, and can be slid back');

  slide(0.8, 0.55, 900, 0.6);
  await stands('transactions', 'A short and slow one');
  const chips = await find('transactions-strip');
  await keeps('transactions', 'the filters', chips.y / tall);
  await tap('tab-index');
  await stands('dashboard', 'Home');
  await keeps('dashboard', 'the chart', (await find('spending-chart')).y / tall);
  await tap('open-settings');
  await stands('settings', 'Settings');
  await swipe('on', 0.6);
  await stands('settings', 'Swiped on Settings');
  shell('input keyevent BACK');
  await stands('dashboard', 'Back');
  say('A short one, the filters, the chart and Settings keep the page');
}
