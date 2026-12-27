import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WORKER_SECRET_NAMES } from '../names.ts';
import { writeSummary } from '../summary.ts';

const root = new URL('../../../', import.meta.url);
const deploy = readFileSync(new URL('.github/workflows/deploy-worker.yml', root), 'utf8');
const web = readFileSync(new URL('.github/workflows/web.yml', root), 'utf8');

/** The text of one step: from its "- name:" line to the next step. */
function step(yaml: string, name: string): string {
  const start = yaml.indexOf(`- name: ${name}`);
  expect(start, `step "${name}" exists`).toBeGreaterThan(-1);
  const rest = yaml.slice(start + 1);
  const next = rest.search(/\n {6}- /);
  return rest.slice(0, next === -1 ? undefined : next);
}

describe('deploy workflow', () => {
  it('requires a manual main release and protected approval instead of automatic migrations', () => {
    expect(deploy).toMatch(/on:\n {2}workflow_dispatch:/);
    expect(deploy).not.toMatch(/^ {2}push:/m);
    expect(deploy).toContain('environment: production-migrations');
    expect(deploy).toContain("if: github.ref == 'refs/heads/main'");
  });

  it('needs only the two Cloudflare secrets and skips cleanly without the token', () => {
    const gate = step(deploy, 'Check for the Cloudflare secrets');
    expect(gate).toContain('ready=false');
    expect(gate).toContain('skipping the Cloudflare deploy');
    expect(gate).not.toMatch(/exit 1[^]*ready=false/); // the skip path does not fail
    expect(deploy).toContain('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}');
    expect(deploy).toContain('CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}');
  });

  it('copies exactly the listed secrets, by the same name, through env only', () => {
    const copy = step(deploy, 'Copy secrets into the Worker');
    const mapped = [...copy.matchAll(/^ {10}([A-Z0-9_]+): \$\{\{ secrets\.([A-Z0-9_]+) \}\}$/gm)];
    expect(mapped.map((m) => m[1]).sort()).toEqual([...WORKER_SECRET_NAMES].sort());
    for (const m of mapped) expect(m[2]).toBe(m[1]);
  });

  it('never puts a secret on a command line or in a run block', () => {
    for (const run of deploy.matchAll(/run: ([^\n]*(?:\n {10}[^\n]*)*)/g)) {
      expect(run[1]).not.toMatch(/\$\{\{\s*secrets\./);
    }
  });

  it('prepares resources before migrating, migrates before deploying, copies secrets after deploying', () => {
    const order = [
      'Resolve existing resources and install maintenance on first release',
      'Pause, drain and make a verified encrypted backup',
      'Keep the encrypted pre-migration backup for seven days',
      "Require this hold's verified backup immediately before migration",
      'Apply D1 migrations',
      'Deploy the Worker',
      'Copy secrets into the Worker',
    ].map((n) => deploy.indexOf(`- name: ${n}`));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('prepares resources without any Teller certificate (Teller shut down its API in July 2026)', () => {
    const prep = step(
      deploy,
      'Resolve existing resources and install maintenance on first release',
    );
    expect(prep).toContain('node backend/recovery/operations.ts prepare-release');
    expect(deploy).not.toContain('TELLER_');
  });

  it('deploys with the generated config, so the committed file keeps its placeholders', () => {
    expect(step(deploy, 'Apply D1 migrations')).toContain('--config wrangler.deploy.toml');
    expect(step(deploy, 'Deploy the Worker')).toContain('--config wrangler.deploy.toml');
    expect(deploy).not.toMatch(/sed -i/);
    expect(deploy).not.toContain('vars.PUBLIC_URL');
  });

  it('deploys the web app to Pages with the same two secrets and prints three URLs', () => {
    expect(deploy).toContain('wrangler pages deploy apps/mobile/dist --project-name manaclaude');
    expect(deploy).toContain('node backend/deploy/summary.ts');
    for (const k of ['WORKER_URL', 'WEB_URL', 'MCP_URL']) expect(deploy).toContain(`${k}:`);
  });

  it('keeps the API token out of the web build', () => {
    const build = step(deploy, 'Export the web build');
    expect(build).toContain('EXPO_PUBLIC_API_URL');
    expect(build).not.toMatch(/APP_API_TOKEN/);
  });

  it('leaves the web build workflow building the artifact', () => {
    expect(web).toContain('npx expo export --platform web');
    expect(web).toContain('upload-artifact');
  });

  it('puts the Chrome extension on the site before it goes anywhere', () => {
    const put = 'node extensions/orders/build.mjs --into apps/mobile/dist';
    for (const [workflow, last] of [
      [web, 'upload-artifact'],
      [deploy, 'wrangler pages deploy'],
    ] as const) {
      expect(workflow.indexOf(put)).toBeGreaterThan(workflow.indexOf('expo export'));
      expect(workflow.indexOf(put)).toBeLessThan(workflow.lastIndexOf(last));
    }
  });
});

describe('backup and local restore workflows', () => {
  const backup = readFileSync(new URL('.github/workflows/backup-production.yml', root), 'utf8');
  const maintenance = readFileSync(new URL('.github/workflows/maintenance.yml', root), 'utf8');
  const restore = readFileSync(new URL('.github/workflows/restore-drill.yml', root), 'utf8');
  it('serializes production operations and resumes only after capture and encrypted upload succeed', () => {
    for (const workflow of [deploy, backup, maintenance])
      expect(workflow).toContain('group: deploy-cloudflare');
    expect(backup).toContain('if: success()');
    expect(backup.indexOf('actions/upload-artifact@v4')).toBeLessThan(
      backup.indexOf('operations.ts off'),
    );
    expect(backup.indexOf('Delete runner plaintext')).toBeLessThan(
      backup.indexOf('operations.ts off'),
    );
    expect(backup).toContain('run: node backend/recovery/control.mjs pause');
    expect(backup).toContain("if: always() && steps.capture.outputs.encrypted == 'true'");
    for (const workflow of [deploy, backup]) {
      expect(workflow).toContain('retention-days: 7');
      expect(workflow).toContain(
        'path: ${{ steps.' +
          (workflow === deploy ? 'backup' : 'capture') +
          '.outputs.encrypted_file }}',
      );
      expect(workflow).not.toMatch(/path:.*(?:bundle|source\.sql|\.private)/);
    }
  });
  it('gives the restore runner no production credentials or remote restore command', () => {
    expect(restore).not.toContain('CLOUDFLARE_');
    expect(restore).not.toContain('APP_API_TOKEN');
    expect(restore).toContain('operations.ts restore');
    expect(restore).toContain('uploaded_release_tag');
    expect(restore).toContain('contents: read');
    expect(restore).not.toContain('--remote');
  });
  it('offers button-only maintenance with explicit on/off/status choices', () => {
    expect(maintenance).toContain("options: [status, 'on', 'off']");
    expect(maintenance).toContain('control.mjs "$MAINTENANCE_MODE"');
  });
});

describe('the workflow that turns two-step sign-in off', () => {
  const off = readFileSync(new URL('.github/workflows/two-step-off.yml', root), 'utf8');
  it('runs by hand on main, after the approval a release needs, and alone', () => {
    expect(off).toMatch(/on:\n {2}workflow_dispatch:\n\n/);
    expect(off).toContain("if: github.ref == 'refs/heads/main'");
    expect(off).toContain('environment: production-migrations');
    expect(off).toContain('group: deploy-cloudflare');
    expect(off).toContain('contents: read');
    expect(off).not.toContain(': write');
  });
  it('has the two Cloudflare secrets and does one thing', () => {
    expect([...off.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1])).toEqual([
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_ACCOUNT_ID',
    ]);
    expect(off.match(/operations\.ts \S+/g)).toEqual(['operations.ts two-step-off']);
  });
});

describe('the key the Android app is signed with', () => {
  const android = readFileSync(new URL('.github/workflows/android.yml', root), 'utf8');
  const apk = 'invented.apk';

  /** Runs the script with a stand-in for Android's own signing tool, which writes down how it was called. */
  function sign(env: Record<string, string>) {
    const folder = mkdtempSync(join(tmpdir(), 'passbook-sign-'));
    for (const version of ['35.0.0', '36.0.0', '9.0.0']) {
      mkdirSync(join(folder, 'build-tools', version), { recursive: true });
      writeFileSync(
        join(folder, 'build-tools', version, 'apksigner'),
        `#!/bin/bash\necho "${version} $*" >> "$LOG"\n[ "$1" = sign ] && cp "$3" "$LOG.key"\necho "Signer #1 certificate SHA-256 digest: 00"\n`,
        { mode: 0o755 },
      );
    }
    const log = join(folder, 'log');
    const run = spawnSync('bash', [fileURLToPath(new URL('apps/mobile/sign-apk.sh', root)), apk], {
      env: { PATH: process.env.PATH, ANDROID_HOME: folder, LOG: log, ...env },
      encoding: 'utf8',
    });
    const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
    const seen = {
      status: run.status,
      said: run.stdout,
      calls: read(log),
      key: read(`${log}.key`),
    };
    rmSync(folder, { recursive: true });
    return seen;
  }

  it('gets the secrets in the one step that signs, and never on a command line', () => {
    const own = step(android, 'Sign the APK with our own key, when there is one');
    expect(own.match(/secrets\./g)).toHaveLength(2);
    expect(android.match(/secrets\./g)).toHaveLength(2);
    expect(android.indexOf('assembleRelease')).toBeLessThan(android.indexOf('secrets.'));
    for (const run of android.matchAll(/run: ([^\n]*(?:\n {10}[^\n]*)*)/g))
      expect(run[1]).not.toContain('secrets.');
  });

  it('is left as it is until both secrets are there', () => {
    expect(sign({})).toMatchObject({ status: 0, calls: '' });
    // What GitHub puts for a secret that isn't set.
    expect(sign({ ANDROID_SIGNING_KEY: '', ANDROID_SIGNING_PASSWORD: '' }).calls).toBe('');
    for (const half of ['ANDROID_SIGNING_KEY', 'ANDROID_SIGNING_PASSWORD']) {
      const { status, said, calls } = sign({ [half]: 'aW52ZW50ZWQ=' });
      expect([status, calls]).toEqual([1, '']);
      expect(said).toContain('Only one of');
    }
  });

  it("is used with the newest tool, and its password isn't in any argument or in the log", () => {
    const { status, said, calls, key } = sign({
      // As it comes off a clipboard, with line breaks.
      ANDROID_SIGNING_KEY: 'aW52ZW50\r\nZWQga2V5\n',
      ANDROID_SIGNING_PASSWORD: 'invented password',
    });
    expect(status).toBe(0);
    expect(key).toBe('invented key');
    expect(calls).toMatch(
      /^36\.0\.0 sign --ks \S+key\.p12 --ks-type PKCS12 --ks-pass env:ANDROID_/,
    );
    expect(calls + said).not.toContain('invented password');
    expect(said).toContain('SHA-256');
    expect(sign({ ANDROID_SIGNING_KEY: '%%%', ANDROID_SIGNING_PASSWORD: 'x' })).toMatchObject({
      status: 1,
      calls: '',
    });
  });
});

describe('run summary', () => {
  it('lists the Worker, web app and MCP URLs and the Zerodha redirect URL', () => {
    const md = writeSummary({
      WORKER_URL: 'https://manaclaude-api.me.workers.dev',
      WEB_URL: 'https://manaclaude.pages.dev',
      MCP_URL: 'https://manaclaude-api.me.workers.dev/mcp',
      WEB_DEPLOYED: 'true',
    });
    expect(md).toContain('https://manaclaude-api.me.workers.dev |');
    expect(md).toContain('https://manaclaude.pages.dev |');
    expect(md).toContain('https://manaclaude-api.me.workers.dev/mcp |');
    expect(md).toContain('https://manaclaude-api.me.workers.dev/v1/link/zerodha_kite/callback');
  });
});
