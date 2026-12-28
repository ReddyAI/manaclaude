import { ask, startBackend, TOKEN, URL_ON_PHONE } from './backend.mjs';
import { APP, crashes, find, install, names, picture, press, running, say, scrollTo, shell, start, tap, wait } from './phone.mjs';

const [apk, pictures] = process.argv.slice(2);
const go = (path) => shell(`am start -W -a android.intent.action.VIEW -d 'passbook://${path}' ${APP}`);
const stop = await startBackend();
install(apk);
shell('logcat -b all -c');
try {
  start({ fresh: true });
  await tap('welcome-survey-skip', 90);
  go('settings/backend');
  for (const [where, text] of [['backend-url', URL_ON_PHONE], ['backend-token', TOKEN]]) {
    await tap(where);
    await wait(500);
    shell(`input text '${text}'`);
    await wait(500);
  }
  press(await scrollTo('backend-save'));
  await find('Connected. Loading your data.', 60);
  await wait(3000);
  go('trouble');
  let n = 0;
  for (const what of ['trouble-press', 'trouble-timer', 'trouble-promise', 'trouble-press']) {
    await tap(what);
    n += 1;
    await wait(4000);
    say(`${what}: ${running() ? 'the app goes on' : 'the app closed'}, ${names().includes(`Pressed ${n}`) ? 'and answers' : 'and the page is not as expected'}`);
  }
  const { problems } = (await ask('GET', '/v1/problems')).body;
  say(problems.map((p) => `${p.number} ${p.kind} ${p.name} ${p.message} ${p.page} ${p.times}`).join('\n'));
  const one = (await ask('GET', `/v1/problems/${problems.at(-1).number}`)).body;
  say(JSON.stringify(one, null, 1).slice(0, 3000));
  picture(`${pictures}/trouble.png`);
  say(crashes() || 'nothing in the crash log');
} catch (e) {
  picture(`${pictures}/trouble-trouble.png`);
  say(`On the screen:\n${names()}\n${crashes()}`);
  throw e;
} finally {
  stop();
}
