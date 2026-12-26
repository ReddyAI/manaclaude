import { find, page, say, shell, size, slide, tap, wait } from './phone.mjs';

/** Turns from tab to tab with the finger, and tries the places where that must not happen. */

const ROW = ['dashboard', 'transactions', 'budgets', 'recurring', 'accounts'];
const PAGES = [...ROW, 'settings'].map((name) => `screen-${name}`);
const pages = () => page().filter((n) => PAGES.includes(n.id));
/** Low on the page, under the chips and charts at the top of it. */
const low = 0.8;

/** Waits for the page the swipe should have ended on, and that no other one is left beside it. */
async function stands(name, after) {
  for (let i = 0; i < 8; i += 1) {
    await wait(400);
    const there = pages().map((n) => n.id);
    if (there.length === 1 && there[0] === `screen-${name}`) return;
  }
  // What the finger was on may have taken the swipe for itself.
  const y = size()[1] * low;
  const touched = page().filter((n) => Math.abs(n.y - y) < 60);
  say(`Where the finger was: ${touched.map((n) => n.id || n.name || n.text).join(' | ')}`);
  const there = pages().map((n) => n.id);
  throw new Error(`${after}: ${there.join(' and ') || 'nothing'} in place of screen-${name}.`);
}

export async function trySwipes() {
  await tap('tab-index');
  await stands('dashboard', 'Home');
  const [width, height] = size();

  for (const name of ROW.slice(1)) {
    slide(0.8, 0.25, 180, low);
    await stands(name, 'Swiped left');
  }
  slide(0.8, 0.25, 180, low);
  await stands('accounts', 'Swiped left on the last page');
  for (const name of ROW.slice(0, -1).reverse()) {
    slide(0.25, 0.8, 180, low);
    await stands(name, 'Swiped right');
  }
  slide(0.25, 0.8, 180, low);
  await stands('dashboard', 'Swiped right on the first page');
  say('Swiping goes through the five tabs and back, and stops at both ends');

  // The finger holds still halfway: both pages are there, side by side.
  const y = Math.round(height * low);
  const at = (part) => Math.round(width * part);
  const touch = (what, x) => shell(`input motionevent ${what} ${x} ${y}`);
  touch('DOWN', at(0.8));
  for (let part = 0.75; part >= 0.45; part -= 0.05) touch('MOVE', at(part));
  await wait(400);
  const held = pages();
  say(`Held: ${held.map((n) => `${n.id} from ${n.left} to ${n.right}`).join(', ')}`);
  for (let part = 0.5; part <= 0.8; part += 0.05) touch('MOVE', at(part));
  touch('UP', at(0.8));
  const [left, right] = ['screen-dashboard', 'screen-transactions'].map((id) =>
    held.find((n) => n.id === id),
  );
  if (!left || !right || left.right > width * 0.8 || Math.abs(left.right - right.left) > 2)
    throw new Error('The two pages are not side by side under the finger.');
  await stands('dashboard', 'Slid back');
  say('The page follows the finger with the next one beside it, and can be slid back');

  slide(0.8, 0.55, 900, low);
  await stands('dashboard', 'A short and slow one');
  await tap('open-settings');
  await stands('settings', 'Settings');
  slide(0.8, 0.25, 180, low);
  await stands('settings', 'Swiped on Settings');
  shell('input keyevent BACK');
  await stands('dashboard', 'Back');
  await tap('tab-transactions');
  await stands('transactions', 'Transactions');
  const chips = await find('transactions-strip');
  slide(0.8, 0.25, 180, chips.y / height);
  await stands('transactions', 'Swiped on the filters');
  say('A short one, Settings and the filters keep the page');
  await tap('tab-index');
  await stands('dashboard', 'Home');
}
