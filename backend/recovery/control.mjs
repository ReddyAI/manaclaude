// Dependency-free pause: it runs before npm install, so later setup failures
// cannot accidentally leave writers enabled. Uses only the existing CF secrets.
//
// Two of its modes belong to a backup, which changes nothing. "ready" says
// whether one can start: not under the hold of a release or of somebody's hand,
// and not with a Worker whose holds don't end by themselves yet. "end-backup"
// ends the hold of a backup and leaves every other one alone.
import { createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export async function control(mode, env = process.env, transport = fetch) {
  const backup = ['ready', 'end-backup'].includes(mode);
  if (
    env.GITHUB_REF !== 'refs/heads/main' ||
    !['workflow_dispatch', ...(backup ? ['schedule'] : [])].includes(env.GITHUB_EVENT_NAME)
  )
    throw new Error('Use main');
  if (!backup && !['pause', 'on', 'off', 'status'].includes(mode)) throw new Error('Invalid mode');
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID)
    throw new Error('Missing configured credentials');
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const sub = await transport(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`,
    {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    },
  );
  const data = await sub.json();
  if (!sub.ok || !data.success || !/^[a-z0-9-]+$/i.test(data.result?.subdomain ?? ''))
    throw new Error('Production origin not found');
  // The same label as operatorToken in operations.ts, which says why it can't change.
  const token = createHmac('sha256', env.CLOUDFLARE_API_TOKEN)
    .update('billionaire-recovery-v1:' + account)
    .digest('hex');
  const request = async (path, body) => {
    const response = await transport(
      `https://manaclaude-api.${data.result.subdomain}.workers.dev/__recovery/${path}`,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (!response.ok) throw new Error('Maintenance control unavailable');
    const state = await response.json();
    if (
      typeof state.on !== 'boolean' ||
      !Number.isSafeInteger(state.active) ||
      !Number.isSafeInteger(state.generation) ||
      state.active < 0 ||
      typeof state.drained !== 'boolean' ||
      (state.drained && (!state.on || state.active !== 0))
    )
      throw new Error('Invalid maintenance state');
    return state;
  };
  let status = await request('status');
  if (status.protocol !== 1) throw new Error('Install the reviewed maintenance release first');
  const { on } = status;
  if (mode === 'ready')
    return { ready: status.timedHolds === true && !on, older: status.timedHolds !== true };
  if (mode === 'end-backup') {
    if (!on || status.until === undefined) return { maintenance: Number(on) };
    status = await request('maintenance', { on: false, generation: status.generation });
    if (status.on) throw new Error('Requested hold state was not confirmed');
    return { maintenance: 0 };
  }
  if (mode !== 'status')
    status = await request(
      'maintenance',
      mode === 'off' ? { on: false, generation: status.generation } : { on: true },
    );
  if ((mode === 'off' && status.on) || (['on', 'pause'].includes(mode) && !status.on))
    throw new Error('Requested hold state was not confirmed');
  if (mode === 'on') {
    const end = Date.now() + 30 * 60_000;
    while (!status.drained) {
      if (!status.on || Date.now() >= end) throw new Error('Drain not confirmed');
      await new Promise((r) => setTimeout(r, 5_000));
      status = await request('status');
    }
  }
  return {
    maintenance: Number(status.on),
    activeWriters: status.active,
    drained: Number(status.drained),
  };
}
/** What each answer of the backup's modes means to whoever reads the run. */
function said({ ready, older }) {
  if (ready) return 'Nothing is in the way of a backup.';
  return older
    ? '::notice::Your backend is from before weekly backups. Nothing was paused and no backup was made. They begin after the next "Deploy to Cloudflare", which makes one itself.'
    : '::error::Saving is paused already, by a release that stopped or by hand. Nothing was changed and no backup was made. Finish that first (Maintenance, or Deploy to Cloudflare again).';
}

const TROUBLE = {
  ready: 'The backend could not be asked. Nothing was paused and no backup was made.',
  'end-backup':
    'Saving could not be turned on again from here. It comes back by itself within the hour after the backup began. Look with Maintenance, mode status.',
};

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const mode = process.argv[2];
  control(mode)
    .then((value) => {
      if (mode !== 'ready') return process.stdout.write(JSON.stringify(value) + '\n');
      if (process.env.GITHUB_OUTPUT)
        appendFileSync(process.env.GITHUB_OUTPUT, `ready=${value.ready}\n`);
      process.stdout.write(said(value) + '\n');
      if (!value.ready && !value.older) process.exitCode = 1;
    })
    .catch(() => {
      console.error(
        `::error::${
          TROUBLE[mode] ??
          'Maintenance could not be confirmed or changed. Do not assume it is off or drained. Install the reviewed release if this is the first run; otherwise inspect Maintenance status.'
        }`,
      );
      process.exitCode = 1;
    });
}
