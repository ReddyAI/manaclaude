import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { ask, startBackend, TOKEN, URL_ON_PHONE } from './backend.mjs';
import {
  APP,
  crashes,
  find,
  gone,
  install,
  names,
  picture,
  press,
  running,
  say,
  scrollTo,
  shell,
  start,
  tap,
  wait,
} from './phone.mjs';

/**
 * What only a phone can show of the crash reports: a page that breaks while the app
 * goes on, and why Android closed the app, which the app learns when it is opened
 * again. With a Worker on this computer that gets the reports.
 * Usage: node problems.mjs <apk> [folder for the pictures]
 */
const [apk, pictures] = process.argv.slice(2);
const PROXY = 8792;

const must = (yes, what) => {
  if (!yes) throw new Error(what);
};
const shot = (name) => pictures && picture(`${pictures}/${name}.png`);
const adb = (...args) => execFileSync('adb', args).toString();
const go = (path) =>
  shell(`am start -W -a android.intent.action.VIEW -d 'passbook://${path}' ${APP}`);

/** Between the phone and the Worker: while `broken`, one rule of your data has nothing inside. */
let broken = false;
const between = http.createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  const { host: _host, connection: _connection, ...headers } = req.headers;
  const answer = await fetch(`${URL_ON_PHONE}${req.url}`, {
    method: req.method,
    headers: { ...headers, 'accept-encoding': 'identity' },
    body: parts.length ? Buffer.concat(parts) : undefined,
  });
  let body = Buffer.from(await answer.arrayBuffer());
  if (broken && req.url === '/v1/dataset')
    body = Buffer.from(JSON.stringify({ ...JSON.parse(body), rules: [null] }));
  const said = Object.fromEntries(answer.headers);
  for (const h of ['content-length', 'content-encoding', 'transfer-encoding']) delete said[h];
  res.writeHead(answer.status, said).end(body);
});
/** The phone's own port 8791 leads here. */
const lead = () => adb('reverse', 'tcp:8791', `tcp:${PROXY}`);

/** The report of this kind, as soon as the Worker has it. */
async function reported(kind, seconds = 60) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const { problems } = (await ask('GET', '/v1/problems')).body;
    const line = problems.find((p) => p.kind === kind);
    if (line) return (await ask('GET', `/v1/problems/${line.number}`)).body;
    if (Date.now() > until) return null;
    await wait(1000);
  }
}

/** Closes the app from outside, opens it again and waits for the report about it. */
async function endedBy(kind, end, seconds) {
  go('budgets');
  await find('screen-budgets');
  await wait(1000);
  end();
  const until = Date.now() + 60_000;
  while (running() && Date.now() < until) await wait(500);
  const closed = !running();
  start();
  const report = closed ? await reported(kind, seconds) : null;
  if (report)
    say(
      `${kind}: ${report.name} on ${report.page}, ${report.os}, ${report.steps.length} steps, first place ${report.places[0] ?? 'not known'}`,
    );
  return report;
}

const stop = await startBackend();
between.listen(PROXY, '127.0.0.1');
install(apk);
shell('logcat -b all -c');
// Otherwise a window about each crash stands in the way.
shell('settings put global hide_error_dialogs 1');
try {
  lead();
  start({ fresh: true });
  await tap('welcome-survey-skip', 90);
  go('settings/backend');
  for (const [where, text] of [
    ['backend-url', URL_ON_PHONE],
    ['backend-token', TOKEN],
  ]) {
    await tap(where);
    await wait(500);
    shell(`input text '${text}'`);
    await wait(500);
  }
  broken = true;
  press(await scrollTo('backend-save'));
  await find('Connected. Loading your data.', 60);
  await wait(4000);

  go('rules');
  await find('screen-broken');
  await find('ask-entry');
  await wait(2500);
  shot('page-broken');
  const page = await reported('page');
  must(page?.page === 'rules' && page.name === 'TypeError', 'The broken page was not reported.');
  say(`A page breaks and the app goes on: ${page.message}, ${page.places[0]}`);
  await tap('broken-home');
  await find('screen-dashboard');
  await gone('screen-broken');
  broken = false;

  const crash = await endedBy('crash', () => shell(`am crash ${APP}`));
  must(crash?.places.length > 0, 'Android closed the app, and no report says where.');
  must(
    crash.steps.some((s) => s.did === 'opened' && /budgets/.test(s.what)),
    'The steps before the crash are missing.',
  );

  // The next two take the emulator's administrator, whom a real phone hasn't.
  adb('root');
  adb('wait-for-device');
  await wait(3000);
  lead();
  const pid = () => shell(`pidof ${APP}`).trim();
  const native = await endedBy('native_crash', () => shell(`kill -SEGV ${pid()}`));
  must(native, 'A crash in native code was not reported.');
  const stuck = await endedBy('not_answering', () => {
    shell(`kill -STOP ${pid()}`);
    for (let i = 0; i < 3; i += 1) shell('input tap 180 400');
  });
  if (!stuck) say('Android called nothing "not answering", so that one was not tried.');

  start();
  await find('screen-dashboard', 60);
  go('status');
  press(await scrollTo(`problem-${crash.number}-copy`));
  await find('Copied');
  shot('status-problems');
  must(running(), 'The app stopped.');
} catch (e) {
  if (pictures) picture(`${pictures}/problems-trouble.png`);
  say(`On the screen:\n${names()}\n${crashes() || shell('logcat -d -t 150')}`);
  throw e;
} finally {
  between.close();
  between.closeAllConnections();
  stop();
}
