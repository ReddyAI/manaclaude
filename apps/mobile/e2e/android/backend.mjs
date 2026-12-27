import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { wait } from './phone.mjs';

/**
 * A Worker on this computer with a fresh database, which the emulated phone
 * reaches at its own 127.0.0.1. Nothing here is a real key. The app has to be
 * built with `usesCleartextTraffic`, because there is no certificate for it.
 */
export const TOKEN = 'e2e-invented-app-token-0001';
const PORT = 8791;
export const URL_ON_PHONE = `http://127.0.0.1:${PORT}`;
const BACKEND = path.resolve(import.meta.dirname, '../../../../backend');

export async function startBackend() {
  const folder = mkdtempSync(path.join(tmpdir(), 'passbook-phone-'));
  const state = path.join(folder, 'state');
  const secrets = path.join(folder, '.dev.vars');
  writeFileSync(
    secrets,
    [
      `APP_API_TOKEN=${TOKEN}`,
      'CREDENTIALS_SECRET=e2e-invented-credentials-secret-0001',
      'MCP_OWNER_PASSWORD=e2e-invented-owner-password',
      'ALLOW_SAMPLE_SEED=true',
      '',
    ].join('\n'),
  );
  const env = {
    ...process.env,
    CI: '1',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: path.join(folder, 'logs'),
    XDG_CONFIG_HOME: path.join(folder, 'config'),
  };
  const local = ['--local', '--persist-to', state];
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'manaclaude', ...local], {
    cwd: BACKEND,
    env,
  });
  const log = openSync(path.join(folder, 'worker.log'), 'a');
  const worker = spawn(
    'npx',
    ['wrangler', 'dev', ...local, '--ip', '127.0.0.1', '--port', String(PORT)].concat(
      '--env-file',
      secrets,
      '--show-interactive-dev-session=false',
    ),
    { cwd: BACKEND, env, stdio: ['ignore', log, log], detached: true },
  );
  const until = Date.now() + 90_000;
  while (!(await fetch(`${URL_ON_PHONE}/health`).catch(() => null))?.ok) {
    if (Date.now() > until) throw new Error('The Worker did not start.');
    await wait(500);
  }
  execFileSync('adb', ['reverse', `tcp:${PORT}`, `tcp:${PORT}`]);
  return () => process.kill(-worker.pid, 'SIGTERM');
}

/** One request to it, as the app sends them. */
export async function ask(method, route, { body, token = TOKEN } = {}) {
  const answer = await fetch(`${URL_ON_PHONE}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: answer.status, body: await answer.json().catch(() => null) };
}
