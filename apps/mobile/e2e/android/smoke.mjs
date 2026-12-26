import {
  crashes,
  drag,
  find,
  install,
  page,
  picture,
  running,
  say,
  shell,
  start,
  tap,
  wait,
} from './phone.mjs';
import { trySwipes } from './swipe.mjs';

/**
 * Installs the app, opens its main pages, swipes between the tabs and scrolls.
 * Fails when the app stops or a page doesn't come. Usage: node smoke.mjs <apk> [folder for the pictures]
 */
const [apk, pictures] = process.argv.slice(2);
const shot = (name) => pictures && picture(`${pictures}/${name}.png`);

install(apk);
shell('logcat -b all -c');
say(`First start: ${start({ fresh: true })} ms`);
await find('welcome-survey-skip', 90);
shot('survey');
await tap('welcome-survey-skip');
await find('screen-dashboard');
for (const [tab, screen] of [
  ['transactions', 'screen-transactions'],
  ['budgets', 'screen-budgets'],
  ['recurring', 'screen-recurring'],
  ['accounts', 'screen-accounts'],
  ['index', 'screen-dashboard'],
]) {
  await tap(`tab-${tab}`);
  await find(screen);
  shot(screen);
  say(`${screen} opens`);
}
await trySwipes();
await tap('open-settings');
await find('screen-settings');
drag(0.75, 0.17, 100);
await wait(1500);
shot('settings');
if (!running() || crashes()) {
  say(crashes() || shell('logcat -d -t 200'));
  throw new Error('The app stopped.');
}
say(`Settings opens and scrolls, with ${page().length} things on the screen`);
