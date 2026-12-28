import { createHmac } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { CloudflareApi } from '../deploy/cloudflare.ts';
import { renderWranglerConfig } from '../deploy/config.ts';
import { KV_TITLES } from '../deploy/names.ts';
import { backup, restoreLocal, verify } from './cli.ts';
import { inventory, type BucketEntry, type BucketSource } from './bucket.ts';
import { canonical, RecoveryError, sha256, MAX_FILE_BYTES } from './data.ts';
import { decryptBackup, encryptBackup, fileHash } from './encryption.ts';
import { REPLACING, restoreInto } from './production.ts';
import { gitIn, installSource } from './source.ts';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const worker = 'manaclaude-api';
const publicOutput = process.stdout.write.bind(process.stdout);
const publicError = process.stderr.write.bind(process.stderr);
function report(value: unknown) {
  publicOutput((typeof value === 'string' ? value : JSON.stringify(value)) + '\n');
}
// The app's name from before December 2026 stays in this label: the running
// Worker holds the token made with it, and a release has to pause that Worker.
export const operatorToken = (token: string, account: string) =>
  createHmac('sha256', token)
    .update('billionaire-recovery-v1:' + account)
    .digest('hex');
export interface Status {
  allowedRelease: string;
  protocol: number;
  on: boolean;
  active: number;
  drained: boolean;
  generation: number;
  release: string;
  proof?: string;
  /** When this hold ends by itself: a backup's does. */
  until?: number;
  /** The Worker can end a hold by itself, and put files of a backup back. */
  timedHolds?: boolean;
  restores?: boolean;
}
/** A backup takes a few minutes. After this long saving comes back, whatever became of the run. */
const BACKUP_MINUTES = 45;
/** Saves that were on their way when a backup began. It gives up on them long before its hold ends. */
const BACKUP_DRAIN_MS = 10 * 60_000;
export class OperatorClient implements BucketSource {
  readonly origin: string;
  readonly token: string;
  readonly transport: typeof fetch;
  constructor(origin: string, token: string, transport: typeof fetch = fetch) {
    this.origin = origin;
    this.token = token;
    this.transport = transport;
    const url = new URL(origin);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/' ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
    )
      throw new RecoveryError('Invalid recovery origin.');
  }
  async request(path: string, body?: unknown) {
    const response = await this.transport(new URL('/__recovery/' + path, this.origin), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new RecoveryError('Recovery control request failed.');
    return response;
  }
  async status() {
    return (await (await this.request('status')).json()) as Status;
  }
  async maintenance(on: boolean, minutes?: number) {
    const body = on
      ? { on, ...(minutes === undefined ? {} : { minutes }) }
      : { on, generation: (await this.status()).generation };
    return (await (await this.request('maintenance', body)).json()) as Status;
  }
  /**
   * Pauses for a release, at a moment without a save on its way. The Worker that runs may be
   * one released before December 28, 2026: there a save that died half-way counts as running
   * for good, and a pause that waits for it can't be ended either. Found first, it stops the
   * release with nothing paused.
   */
  async pauseForRelease(maxMs = 22 * 60_000, delayMs = 5_000) {
    const end = Date.now() + maxMs;
    for (;;) {
      const { on, active } = await this.status();
      // A release that stopped under its pause goes on under it.
      if (on || active === 0) return this.maintenance(true);
      if (Date.now() >= end)
        throw new RecoveryError(
          "A save that began more than 20 minutes ago never finished. Nothing was paused or changed, and saving works as before. Don't turn maintenance on by hand: tell Claude first.",
        );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  async drain(maxMs = 30 * 60_000, delayMs = 5_000) {
    const end = Date.now() + maxMs;
    for (;;) {
      const status = await this.status();
      if (!status.on || status.protocol !== 1)
        throw new RecoveryError('Maintenance hold is missing.');
      if (status.drained && status.active === 0) return status;
      if (Date.now() >= end)
        throw new RecoveryError('Drain timed out: a save that began before never finished.');
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  async list() {
    const entries: BucketEntry[] = [],
      cursors = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = (await (await this.request('objects', { cursor })).json()) as {
        objects: BucketEntry[];
        cursor: string | null;
      };
      entries.push(...page.objects);
      cursor = page.cursor;
      if (cursor && cursors.has(cursor)) throw new RecoveryError('Bucket pagination repeated.');
      if (cursor) cursors.add(cursor);
      if (cursors.size > 100_000) throw new RecoveryError('Bucket pagination limit exceeded.');
    } while (cursor);
    return inventory(entries);
  }
  async read(key: string) {
    const response = await this.request('object', { key });
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    if (!response.body) throw new RecoveryError('Missing object body.');
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > MAX_FILE_BYTES) {
        await response.body.cancel().catch(() => undefined);
        throw new RecoveryError('Object exceeds supported 20 MiB capture limit.');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  /** The app shows when the newest backup was made. */
  async backedUp(at: string) {
    await this.request('backed-up', { at, run: process.env.GITHUB_RUN_ID });
  }
  /** Puts one file of a backup back, with all that was known about it. */
  async write(entry: BucketEntry, bytes: Uint8Array) {
    const { key, httpMetadata, customMetadata } = entry;
    const response = await this.transport(new URL('/__recovery/put-object', this.origin), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/octet-stream',
        'x-recovery-object': encodeURIComponent(
          JSON.stringify({ key, httpMetadata, customMetadata }),
        ),
      },
      body: Buffer.from(bytes),
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new RecoveryError('A file could not be put back.');
  }
}

export async function captureAndDrill(
  client: OperatorClient,
  sql: string,
  root: string,
  schemaMigrations?: string[],
  expectedHold?: Status,
) {
  const hold = await client.status();
  if (
    expectedHold &&
    (hold.generation !== expectedHold.generation || hold.release !== expectedHold.release)
  )
    throw new RecoveryError('Maintenance changed across D1 export; no verified backup.');
  if (hold.allowedRelease !== hold.release)
    throw new RecoveryError(
      'Maintenance release fence does not match the served Worker; complete the approved release before capture.',
    );
  if (!hold.drained || !hold.on || hold.active)
    throw new RecoveryError('Writers have not drained.');
  const before = await client.list();
  const result = await backup({
    sqlPath: sql,
    output: join(root, 'bundle'),
    writersStopped: true,
    bucket: client,
    schemaMigrations,
    readFile: async (ref) => {
      const object = before.find((o) => o.key === ref.key);
      if (!object) throw new RecoveryError('Referenced original is missing from R2.');
      return {
        bytes: await client.read(ref.key),
        contentType: object.httpMetadata.contentType ?? '',
      };
    },
  });
  await writeFile(join(root, 'capture.json'), JSON.stringify(result), { flag: 'wx', mode: 0o600 });
  const { image, manifest } = await verify(join(root, 'bundle'), result.manifestSha256);
  if (
    !manifest.bucket ||
    canonical(before) !== canonical(manifest.bucket.map(({ sha256: _sha, ...o }) => o)) ||
    canonical(before) !== canonical(await client.list())
  )
    throw new RecoveryError('Full R2 inventory does not equal the captured set.');
  const target = join(root, 'restore-drill');
  try {
    await restoreLocal(join(root, 'bundle'), result.manifestSha256, target);
  } finally {
    await rm(target, { recursive: true, force: true });
  }
  const after = await client.status();
  if (!after.drained || after.generation !== hold.generation || after.release !== hold.release)
    throw new RecoveryError('Maintenance generation or Worker changed during backup.');
  return { result, image, manifest, hold };
}

type QueryResult = { success: boolean; results: Record<string, unknown>[] };
export async function query(api: CloudflareApi, database: string, sql: string) {
  const response = await api.call<QueryResult[]>('POST', `/d1/database/${database}/query`, { sql });
  if (!response.result?.every((r) => r.success)) throw new RecoveryError('D1 query failed.');
  return response.result.flatMap((r) => r.results);
}
async function existing(api: CloudflareApi) {
  const databases = await api.call<{ name: string; uuid: string }[]>(
    'GET',
    '/d1/database?per_page=100',
  );
  const database = databases.result?.find((d) => d.name === 'manaclaude')?.uuid;
  const sub = await api.call<{ subdomain: string }>('GET', '/workers/subdomain');
  if (!database || !sub.result?.subdomain)
    throw new RecoveryError('Existing production resources were not found.');
  return { database, origin: `https://${worker}.${sub.result.subdomain}.workers.dev` };
}
/**
 * The way back in when the authenticator app and the backup codes are both gone.
 * Empties the tables that turnOff() in src/services/two-step.ts empties, so the
 * API token opens the backend again and every device connects with that.
 */
export async function turnOffTwoStep(api: CloudflareApi, database: string): Promise<boolean> {
  const tables = (
    await query(
      api,
      database,
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('two_step', 'change_log')",
    )
  ).map((t) => t.name);
  if (!tables.includes('two_step'))
    throw new RecoveryError('This backend is from before two-step sign-in, so there is none.');
  const count = async () =>
    Number((await query(api, database, 'SELECT COUNT(*) AS n FROM two_step'))[0]?.n);
  const wasOn = (await count()) > 0;
  await query(
    api,
    database,
    [
      // This goes round the backend, so it writes its own row in the record of changes.
      ...(tables.includes('change_log')
        ? [
            `INSERT INTO change_log (at, who, by_name, what, kind, fields)
             SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'outside', 'GitHub', 'turned_off', 'sign_in', '{}'
             FROM two_step`,
          ]
        : []),
      'DELETE FROM two_step',
      'DELETE FROM two_step_codes',
      'DELETE FROM devices',
      "DELETE FROM connection_credentials WHERE connection_id IN ('two_step', 'two_step_new')",
    ].join('; '),
  );
  if ((await count()) !== 0) throw new RecoveryError('Two-step sign-in is still on.');
  return wasOn;
}
/** What a backup does by itself every Sunday. Everything else is started by hand. */
const SCHEDULED = ['backup', 'note-backup'];
async function assertMain(action: string) {
  const ref = process.env.GITHUB_REF;
  const event = process.env.GITHUB_EVENT_NAME;
  const scheduled = event === 'schedule' && SCHEDULED.includes(action);
  if (ref !== 'refs/heads/main' || (event !== 'workflow_dispatch' && !scheduled))
    throw new RecoveryError('Use the manual workflow on main.');
  // Something merged meanwhile changes nothing about a backup: it reads what the Worker runs.
  if (SCHEDULED.includes(action)) return;
  const response = await fetch(
    `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/git/ref/heads/main`,
    {
      headers: {
        authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
      },
      redirect: 'error',
    },
  );
  if (
    !response.ok ||
    ((await response.json()) as { object: { sha: string } }).object.sha !== process.env.GITHUB_SHA
  )
    throw new RecoveryError('Workflow main changed; run the current main workflow.');
}
async function protection(requireReview = true) {
  const response = await fetch(
    `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/environments/production-migrations`,
    {
      headers: {
        authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
      },
      redirect: 'error',
    },
  );
  const data = (await response.json()) as {
    protection_rules?: { type: string; reviewers?: { reviewer: { login?: string } }[] }[];
  };
  if (
    !response.ok ||
    !data.protection_rules?.some(
      (p) =>
        p.type === 'required_reviewers' && p.reviewers?.some((r) => r.reviewer.login === 'ReddyAI'),
    )
  )
    throw new RecoveryError(
      'Configure Sankar as required reviewer on production-migrations first.',
    );
  if (!requireReview) return;
  const reviews = await fetch(
    `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/approvals`,
    {
      headers: {
        authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
      },
      redirect: 'error',
    },
  );
  const history = (await reviews.json()) as {
    state: string;
    user: { login: string };
    environments: { name: string }[];
  }[];
  if (
    !reviews.ok ||
    !history.some(
      (r) =>
        r.state === 'approved' &&
        r.user.login === 'ReddyAI' &&
        r.environments.some((e) => e.name === 'production-migrations'),
    )
  )
    throw new RecoveryError('This pinned release has no recorded Sankar approval.');
}
async function privateCommand(root: string, command: string, args: string[], cwd = repo) {
  // Tools may print SQL, signed URLs or filenames: neither stdout nor stderr reaches Actions.
  const { open } = await import('node:fs/promises');
  const log = await open(join(root, 'command.private'), 'a', 0o600);
  try {
    await new Promise<void>((yes, no) => {
      const child = spawn(command, args, {
        cwd,
        stdio: ['ignore', log.fd, log.fd],
        env: process.env,
      });
      child.on('error', () => no(new RecoveryError('Private command could not start.')));
      child.on('close', (code) =>
        code === 0 ? yes() : no(new RecoveryError('Private command failed.')),
      );
    });
  } finally {
    await log.close();
  }
}
async function configure(
  api: CloudflareApi,
  root: string,
  values: Awaited<ReturnType<typeof existing>>,
  source = repo,
  release = process.env.GITHUB_SHA!,
) {
  const namespaces = await api.call<{ id: string; title: string }[]>(
    'GET',
    '/storage/kv/namespaces?per_page=100',
  );
  const kv = namespaces.result?.find((n) => (KV_TITLES as readonly string[]).includes(n.title));
  if (!kv) throw new RecoveryError('Existing OAuth namespace not found.');
  const toml = await readFile(join(source, 'backend/wrangler.toml'), 'utf8');
  const config = renderWranglerConfig(toml, {
    databaseId: values.database,
    kvId: kv.id,
    publicUrl: values.origin,
  }).replace('[vars]', `[vars]\nRELEASE_COMMIT = "${release}"`);
  await writeFile(join(source, 'backend/wrangler.deploy.toml'), config, { mode: 0o600 });
  await writeFile(join(root, 'database.json'), JSON.stringify(values), { mode: 0o600 });
}
async function activeRelease(
  api: CloudflareApi,
  client: OperatorClient,
  expected: string,
  database: string,
) {
  const domains = await api.call<{ enabled: boolean; previews_enabled: boolean }>(
    'GET',
    `/workers/scripts/${worker}/subdomain`,
  );
  if (!domains.result?.enabled || domains.result.previews_enabled !== false)
    throw new RecoveryError(
      'Production origin must be enabled with old version preview URLs disabled.',
    );
  const status = await client.status();
  const deployment = await api.call<{ versions: { version_id: string; percentage: number }[] }[]>(
    'GET',
    `/workers/scripts/${worker}/deployments`,
  );
  // API returns { deployments: [...] } on current Workers API.
  const data = deployment.result as unknown as {
    deployments?: { versions: { version_id: string; percentage: number }[] }[];
  };
  const versions = (Array.isArray(deployment.result) ? deployment.result : data?.deployments)?.[0]
    ?.versions;
  if (
    !versions ||
    versions.length !== 1 ||
    versions[0]?.percentage !== 100 ||
    status.release !== expected
  )
    throw new RecoveryError(
      'Active Worker release or traffic allocation is not the pinned main release.',
    );
  const version = await api.call<{
    resources?: {
      bindings?: {
        name: string;
        text?: string;
        id?: string;
        database_id?: string;
        bucket_name?: string;
      }[];
    };
  }>('GET', `/workers/scripts/${worker}/versions/${versions[0].version_id}`);
  if (
    !version.result?.resources?.bindings?.some(
      (b) => b.name === 'RELEASE_COMMIT' && b.text === expected,
    )
  )
    throw new RecoveryError('Active version lacks matching main provenance.');
  if (version.result.resources.bindings.some((b) => b.name === 'MAINTENANCE_TEST_DEFAULT'))
    throw new RecoveryError('Test-only maintenance defaults must not be present in production.');
  const bindings = version.result.resources.bindings;
  if (!bindings.some((b) => b.name === 'PUBLIC_URL' && b.text === client.origin.replace(/\/$/, '')))
    throw new RecoveryError('Worker PUBLIC_URL does not match the verified production origin.');
  if (
    !bindings.some((b) => b.name === 'DB' && (b.id ?? b.database_id) === database) ||
    !bindings.some((b) => b.name === 'FILES' && b.bucket_name === 'manaclaude-files')
  )
    throw new RecoveryError('Worker D1/R2 bindings do not match the production capture targets.');
  return status;
}

export async function rolloutChecks(
  api: CloudflareApi,
  database: string,
  client: OperatorClient,
  expected: string,
  captured: Awaited<ReturnType<typeof captureAndDrill>>,
  emit: (value: unknown) => void = report,
) {
  phase = '3a: applied migration journal and pinned main Worker provenance';
  const names =
    captured.manifest.schemaMigrations ??
    (await readdir(join(repo, 'backend/migrations'))).filter((n) => n.endsWith('.sql')).sort();
  const recorded = (await query(api, database, 'SELECT name FROM d1_migrations ORDER BY name')).map(
    (r) => r.name,
  );
  if (canonical(recorded) !== canonical(names))
    throw new RecoveryError('3a failed: migration journal mismatch.');
  await activeRelease(api, client, expected, database);
  emit('3a passed');
  phase = '3b: exact trigger definitions and revision singletons';
  const triggers = (
    await query(api, database, "SELECT sql FROM sqlite_schema WHERE type='trigger' ORDER BY name")
  ).map((r) => r.sql);
  if (canonical(triggers) !== canonical(captured.image.triggers))
    throw new RecoveryError('3b failed: exact triggers differ.');
  for (const table of ['history_revision', 'investment_revision']) {
    const rows = await query(api, database, `SELECT id, revision FROM ${table}`);
    if (
      rows.length !== 1 ||
      rows[0]?.id !== 1 ||
      !/^[a-f0-9]{64}$/.test(String(rows[0]?.revision)) ||
      canonical(rows) !== canonical(captured.image.tables.find((t) => t.name === table)?.rows)
    )
      throw new RecoveryError('3b failed: revision singleton mismatch.');
  }
  emit('3b passed');
  // 3d was written as a one-time baseline after the #35/#36/#38 rollouts:
  // it expected no saved history policy, bank review or investment archive
  // row. Saving History sources, deciding a bank review and an archived
  // holding are normal use, so a nonzero count is reported (the rows are in
  // the backup just captured) and no longer stops a backup or a release.
  phase = '3d: policy, review and archive counts';
  const counts: Record<string, number> = {};
  for (const table of ['history_policy', 'history_bank_reviews', 'investment_archive']) {
    const rows = await query(api, database, `SELECT count(*) AS count FROM ${table}`);
    const count = rows[0]?.count;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      throw new RecoveryError('3d failed: a policy, review or archive count could not be read.');
    counts[table + 'Rows'] = count;
    emit({ [table + 'Rows']: count });
  }
  if (Object.values(counts).every((n) => n === 0)) emit('3d passed');
  else
    emit(
      '::notice title=3d::3d reported: History sources settings, bank reviews or archived holdings exist (counts above). They come from using the app, are included in this backup, and are not changed.',
    );
}

async function outputs(values: Record<string, string>) {
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      Object.entries(values)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(''),
    );
}
const BEFORE_PAUSE = 'wait for saves to finish';
let phase = 'preflight';
export async function run(action: string) {
  process.umask(0o077);
  if (action === 'cleanup') {
    const root = process.env.RECOVERY_PRIVATE_ROOT;
    if (
      root &&
      resolve(root).startsWith(resolve(process.env.RUNNER_TEMP ?? tmpdir()) + '/passbook-recovery-')
    )
      await rm(root, { recursive: true, force: true });
    return;
  }
  if (action === 'restore') {
    phase = 'decrypt';
    const input = process.env.RECOVERY_INPUT;
    if (!input || !process.env.BACKUP_PASSPHRASE)
      throw new RecoveryError('Encrypted backup and passphrase are required.');
    const parent = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'passbook-recovery-'));
    await outputs({ private_root: parent });
    try {
      const root = await decryptBackup(
        input,
        join(parent, 'decrypted'),
        process.env.BACKUP_PASSPHRASE,
      );
      const capture = JSON.parse(await readFile(join(root, 'capture.json'), 'utf8')) as {
        manifestSha256: string;
      };
      phase = 'verify';
      const { manifest, image } = await verify(join(root, 'bundle'), capture.manifestSha256);
      if (!manifest.bucket) throw new RecoveryError('A whole-bucket backup is required.');
      phase = 'restore-local';
      await restoreLocal(join(root, 'bundle'), capture.manifestSha256, join(root, 'restore-drill'));
      report(
        JSON.stringify({
          tables: manifest.tables.length,
          r2Objects: manifest.bucket.length,
          manifestSha256: capture.manifestSha256,
          databaseSha256: manifest.database.sha256,
          triggers: image.triggers.length,
          encryptedSha256: await fileHash(input),
        }),
      );
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
    report('Restore drill passed; disposable copy deleted.');
    return;
  }
  await assertMain(action);
  const token = process.env.CLOUDFLARE_API_TOKEN,
    account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account)
    throw new RecoveryError('Existing Cloudflare Actions secrets are required.');
  const api = new CloudflareApi(token, account);
  const values = await existing(api);
  const client = new OperatorClient(values.origin, operatorToken(token, account));
  if (action === 'off' || action === 'release-resume') {
    if (action === 'release-resume') {
      phase = 'post-deployment provenance and schema';
      await activeRelease(api, client, process.env.GITHUB_SHA!, values.database);
      const names = (await readdir(join(repo, 'backend/migrations')))
        .filter((n) => n.endsWith('.sql'))
        .sort();
      if (
        canonical(
          (await query(api, values.database, 'SELECT name FROM d1_migrations ORDER BY name')).map(
            (r) => r.name,
          ),
        ) !== canonical(names)
      )
        throw new RecoveryError('Post-deployment migration journal differs.');
      const { DatabaseSync } = await import('node:sqlite');
      const expected = new DatabaseSync(':memory:');
      try {
        for (const name of names)
          expected.exec(await readFile(join(repo, 'backend/migrations', name), 'utf8'));
        if (
          canonical(
            expected
              .prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger' ORDER BY name")
              .all(),
          ) !==
          canonical(
            await query(
              api,
              values.database,
              "SELECT name,sql FROM sqlite_schema WHERE type='trigger' ORDER BY name",
            ),
          )
        )
          throw new RecoveryError('Post-deployment triggers differ.');
      } finally {
        expected.close();
      }
      for (const table of ['history_revision', 'investment_revision']) {
        const rows = await query(api, values.database, `SELECT id,revision FROM ${table}`);
        if (
          rows.length !== 1 ||
          rows[0]?.id !== 1 ||
          !/^[a-f0-9]{64}$/.test(String(rows[0]?.revision))
        )
          throw new RecoveryError('Post-deployment revision invalid.');
      }
      phase = 'fence old Worker versions before resume';
      await client.request('activate', {
        release: process.env.GITHUB_SHA!,
        generation: (await client.status()).generation,
      });
    }
    phase = 'resume';
    const state = await client.maintenance(false);
    if (state.on) throw new RecoveryError('Maintenance did not turn off.');
    report('Maintenance off');
    // Only now the Worker that keeps this is there. The release is done either way.
    if (action === 'release-resume' && process.env.BACKUP_MADE_AT)
      await client
        .backedUp(process.env.BACKUP_MADE_AT)
        .catch(() =>
          report('::warning::The app could not be told about the backup of this release.'),
        );
    return;
  }
  if (action === 'two-step-off') {
    phase = 'recorded approval';
    await protection();
    phase = 'turn off two-step sign-in';
    report(
      (await turnOffTwoStep(api, values.database))
        ? 'Two-step sign-in is off. Open Passbook with the address and the API token.'
        : 'Two-step sign-in was off already.',
    );
    return;
  }
  if (action === 'status') {
    const s = await client.status();
    report(
      JSON.stringify({
        maintenance: Number(s.on),
        activeWriters: s.active,
        drained: Number(s.drained),
      }),
    );
    return;
  }
  if (action === 'on') {
    phase = 'maintenance on';
    await client.maintenance(true);
    phase = 'drain';
    const state = await client.drain();
    report(JSON.stringify({ maintenance: 1, activeWriters: state.active, drained: 1 }));
    return;
  }
  if (action === 'pre-migration') {
    phase = 'unexpired encrypted backup artifact';
    const response = await fetch(
      `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/artifacts?per_page=100`,
      {
        headers: {
          authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          accept: 'application/vnd.github+json',
        },
        redirect: 'error',
      },
    );
    const artifacts = (await response.json()) as {
      artifacts: { name: string; expired: boolean; size_in_bytes: number }[];
    };
    if (
      !response.ok ||
      !artifacts.artifacts?.some(
        (a) => a.name === 'passbook-backup-encrypted' && !a.expired && a.size_in_bytes > 0,
      )
    )
      throw new RecoveryError(
        'The encrypted backup artifact is missing or expired; do not apply migrations.',
      );
    const s = await client.status();
    if (!s.drained || !s.on || !s.proof || s.proof !== process.env.RECOVERY_PROOF)
      throw new RecoveryError('Verified backup proof for this maintenance hold is missing.');
    report('Verified backup and drained maintenance hold passed');
    return;
  }
  if (action === 'note-backup') {
    phase = 'tell the app';
    await client.backedUp(process.env.BACKUP_MADE_AT ?? '');
    report('Backup noted for the app.');
    return;
  }
  const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'passbook-recovery-'));
  await outputs({ private_root: root });
  process.env.TMPDIR = join(root, 'tmp');
  process.env.XDG_CONFIG_HOME = join(root, 'config');
  process.env.WRANGLER_LOG_PATH = join(root, 'wrangler-logs/');
  process.env.WRANGLER_SEND_METRICS = 'false';
  await mkdir(process.env.TMPDIR);
  await mkdir(process.env.XDG_CONFIG_HOME);
  if (action === 'configure-release') {
    phase = 'protected migration approval';
    await protection();
    await configure(api, root, values);
    return;
  }
  if (action === 'prepare-release' || action === 'bootstrap') {
    phase = 'required approval protection';
    await protection(action === 'bootstrap');
    if (!process.env.BACKUP_PASSPHRASE || Buffer.byteLength(process.env.BACKUP_PASSPHRASE) < 20)
      throw new RecoveryError('Set BACKUP_PASSPHRASE first.');
    const settings = await api.call<{ bindings: { name: string }[] }>(
      'GET',
      `/workers/scripts/${worker}/settings`,
    );
    if (!Array.isArray(settings.result?.bindings))
      throw new RecoveryError('Worker binding metadata is unavailable.');
    const firstInstall = !settings.result.bindings.some((b) => b.name === 'MAINTENANCE');
    if (firstInstall && (action !== 'bootstrap' || process.env.INSTALL_MAINTENANCE !== 'true'))
      throw new RecoveryError(
        'The missing gate requires the explicit first-install choice and protected approval.',
      );
    if (!firstInstall && action === 'bootstrap')
      throw new RecoveryError(
        'Maintenance is already installed; leave the first-install choice off.',
      );
    // The first installation applies no migration, so it installs the gate on
    // the newest main commit whose migrations equal production's journal: main
    // itself when nothing is pending. The next release backs up, applies the
    // pending migrations after approval and deploys main.
    let source = repo,
      release = process.env.GITHUB_SHA!;
    if (firstInstall) {
      phase = 'first installation schema gate';
      const journal = (
        await query(api, values.database, 'SELECT name FROM d1_migrations ORDER BY name')
      ).map((r) => String(r.name));
      const chosen = await installSource(gitIn(repo), journal);
      if (chosen.head !== process.env.GITHUB_SHA)
        throw new RecoveryError('Workflow main changed; run the current main workflow.');
      if (chosen.commit !== chosen.head) {
        phase = 'prepare the Worker source that matches production';
        source = join(root, 'source');
        release = chosen.commit;
        await gitIn(repo)(['worktree', 'add', '--detach', source, chosen.commit]);
        await privateCommand(root, 'npm', ['ci'], source);
        report(
          `First installation uses main at ${chosen.commit}, the newest commit whose database matches production. ${chosen.pending.length} newer migration(s) (${chosen.pending.join(', ')}) wait for the next release, which backs up first and asks for approval.`,
        );
      }
    }
    await configure(api, root, values, source, release);
    phase = 'operator authentication';
    await api.call('PUT', `/workers/scripts/${worker}/secrets`, {
      name: 'RECOVERY_OPERATOR_TOKEN',
      type: 'secret_text',
      text: client.token,
    });
    if (firstInstall) {
      phase = 'install closed maintenance gate';
      await privateCommand(
        root,
        process.execPath,
        [
          join(source, 'node_modules/wrangler/bin/wrangler.js'),
          'deploy',
          '--config',
          'wrangler.deploy.toml',
          '--tag',
          release,
        ],
        join(source, 'backend'),
      );
    }
    phase = 'confirm maintenance control installation';
    let installed = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        installed = (await client.status()).protocol === 1;
      } catch {
        /* Secret/deployment propagation only; never redeploy as a fallback. */
      }
      if (installed) break;
      await new Promise((r) => setTimeout(r, 5_000));
    }
    if (!installed)
      throw new RecoveryError(
        'Maintenance control could not be confirmed; no migration is permitted.',
      );
    phase = BEFORE_PAUSE;
    await client.pauseForRelease();
    await outputs({
      ready: 'true',
      worker_url: values.origin,
      mcp_url: values.origin + '/mcp',
      web_url:
        'https://' +
        (await api.call<{ subdomain: string }>('GET', '/pages/projects/manaclaude')).result!
          .subdomain,
    });
    report('Release preparation passed; maintenance is on.');
    return;
  }
  if (action === 'restore-apply') {
    phase = 'recorded approval';
    await protection();
    await putBack(api, client, values.database, root);
    return;
  }
  if (!['backup', 'release-backup', 'restore-backup'].includes(action))
    throw new RecoveryError('Unknown recovery operation.');
  if (!process.env.BACKUP_PASSPHRASE || Buffer.byteLength(process.env.BACKUP_PASSPHRASE) < 20)
    throw new RecoveryError('Set BACKUP_PASSPHRASE first.');
  if (action === 'restore-backup') {
    phase = 'recorded approval';
    if (process.env.RESTORE_CONFIRM !== CONFIRM)
      throw new RecoveryError(`Type "${CONFIRM}" to go on.`);
    await protection();
    const { restores, on } = await client.status();
    if (!restores)
      throw new RecoveryError(
        'The backend that runs is from before restores. Release main first, then restore.',
      );
    // A pause that was there before belongs to somebody else, if this stops early.
    await outputs({ was_paused: String(on) });
  }
  // A backup by itself changes nothing, so its hold ends whatever happens. A release and a
  // restore go on under theirs.
  const alone = action === 'backup';
  phase = 'maintenance on';
  await client.maintenance(true, alone ? BACKUP_MINUTES : undefined);
  try {
    await capture(api, client, values.database, root, alone ? BACKUP_DRAIN_MS : undefined);
  } finally {
    // The workflow tries again after this, and the Worker ends the hold itself in the end.
    if (alone) await client.maintenance(false).catch(() => undefined);
  }
}

/** What has to be typed before a backup replaces what is there. */
const CONFIRM = 'replace my data';

/** Runs wrangler on the database in use. What it prints stays private. */
async function wranglerD1(root: string, database: string, args: string[]) {
  const config = join(root, 'd1.json');
  await writeFile(
    config,
    JSON.stringify({
      name: worker,
      compatibility_date: '2026-10-15',
      d1_databases: [{ binding: 'DB', database_name: 'manaclaude', database_id: database }],
    }),
    { mode: 0o600 },
  );
  await privateCommand(root, process.execPath, [
    join(repo, 'node_modules/wrangler/bin/wrangler.js'),
    'd1',
    args[0]!,
    'manaclaude',
    '--remote',
    '--config',
    config,
    ...args.slice(1),
  ]);
}

async function exportDatabase(root: string, database: string, name: string) {
  const sql = join(root, name);
  await wranglerD1(root, database, ['export', '--skip-confirmation', '--output', sql]);
  return sql;
}

const journalOf = async (api: CloudflareApi, database: string) =>
  (await query(api, database, 'SELECT name FROM d1_migrations ORDER BY name')).map((r) =>
    String(r.name),
  );

/** Everything there is, checked, tried out and encrypted, while saving is paused. */
async function capture(
  api: CloudflareApi,
  client: OperatorClient,
  database: string,
  root: string,
  drainMs?: number,
) {
  phase = 'drain';
  const sourceHold = await client.drain(drainMs);
  phase = 'source release provenance';
  // The Worker says which commit it runs. Main may be ahead of that.
  const expected = (await client.status()).release;
  if (!/^[a-f0-9]{40}$/.test(expected))
    throw new RecoveryError('Production release provenance is missing.');
  await activeRelease(api, client, expected, database);
  if (expected !== process.env.GITHUB_SHA) {
    const compared = await fetch(
      `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/compare/${expected}...${process.env.GITHUB_SHA}`,
      {
        headers: {
          authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          accept: 'application/vnd.github+json',
        },
        redirect: 'error',
      },
    );
    if (
      !compared.ok ||
      !['ahead', 'identical'].includes(((await compared.json()) as { status: string }).status)
    )
      throw new RecoveryError('Deployed source is not an ancestor of the approved main release.');
  }
  phase = 'export';
  const sql = await exportDatabase(root, database, 'source.sql');
  phase = 'capture verify restore-local inventory';
  const captured = await captureAndDrill(
    client,
    sql,
    root,
    await journalOf(api, database),
    sourceHold,
  );
  phase = 'encrypt';
  const encrypted = join(root, 'backup.enc');
  const summary = await encryptBackup(root, encrypted, process.env.BACKUP_PASSPHRASE!);
  await outputs({
    encrypted: 'true',
    encrypted_file: encrypted,
    proof: captured.result.manifestSha256,
    made_at: new Date().toISOString(),
  });
  report(
    JSON.stringify({
      ...summary,
      tables: captured.manifest.tables,
      r2Objects: captured.manifest.bucket!.length,
      originalBytes: captured.manifest.bucket!.reduce((n, o) => n + o.bytes, 0),
      manifestSha256: captured.result.manifestSha256,
      databaseBytes: captured.manifest.database.bytes,
      databaseSha256: captured.manifest.database.sha256,
      triggers: captured.image.triggers.length,
      triggersSha256: sha256(canonical(captured.image.triggers)),
    }),
  );
  report('Backup verified; restore drill passed; whole R2 inventory matched.');
  report(
    '3c: Complete retained versioned logs with write/row IDs can establish past write impact; missing, sampled or expired logs and a new tail cannot rule it out. Historical impact is not certified by this backup.',
  );
  phase = 'rollout checks';
  // The Worker that runs can precede this main.
  await rolloutChecks(api, database, client, expected, captured);
  phase = 'record verified proof';
  await client.request('proof', {
    proof: captured.result.manifestSha256,
    generation: captured.hold.generation,
  });
}

/** Opens a bundle that a step of this run left behind or unpacked, and checks all of it again. */
async function openBundle(root: string) {
  const { manifestSha256 } = JSON.parse(await readFile(join(root, 'capture.json'), 'utf8')) as {
    manifestSha256: string;
  };
  const { image, manifest } = await verify(join(root, 'bundle'), manifestSha256);
  if (!manifest.bucket || !manifest.schemaMigrations)
    throw new RecoveryError('Only a backup made by these workflows can be put back.');
  return {
    bundle: join(root, 'bundle'),
    manifestSha256,
    image,
    bucket: manifest.bucket,
    migrations: manifest.schemaMigrations,
    madeAt: manifest.createdAt,
  };
}

/** Replaces what is in production with a backup. What was there is in the backup made just before. */
async function putBack(api: CloudflareApi, client: OperatorClient, database: string, root: string) {
  phase = 'open the backup';
  const input = process.env.RECOVERY_INPUT;
  const before = process.env.PRESENT_ROOT;
  const passphrase = process.env.BACKUP_PASSPHRASE;
  if (!input || !before || !passphrase)
    throw new RecoveryError('The backup, the state before it and the passphrase are required.');
  const wanted = await openBundle(await decryptBackup(input, join(root, 'wanted'), passphrase));
  phase = 'the state before the restore';
  const present = await openBundle(before);
  const hold = await client.status();
  if (!hold.on || !hold.drained || hold.until || hold.proof !== present.manifestSha256)
    throw new RecoveryError('The backup of what is there now does not belong to this pause.');
  if (canonical(await journalOf(api, database)) !== canonical(present.migrations))
    throw new RecoveryError('The database changed after its backup.');
  const done = await restoreInto(
    {
      client,
      execute: (sql) => wranglerD1(root, database, ['execute', '--yes', '--file', sql]),
      dump: async () => readFile(await exportDatabase(root, database, 'after.sql'), 'utf8'),
    },
    present,
    wanted,
    root,
    async (next) => {
      phase = next;
      if (next === REPLACING) await outputs({ replacing: 'true' });
    },
  );
  report(JSON.stringify(done));
  report('Restored: every table and every file equals the backup.');
}

/** What a stopped run leaves behind, in words for whoever reads it on GitHub. */
export function failure(action: string, at: string, reason: string) {
  if (action === 'two-step-off') return `Two-step sign-in was not turned off (${at}). ${reason}`;
  if (action === 'backup')
    return `No backup this time (${at}). ${reason} Nothing was changed, and saving is on again within minutes.`;
  if (action === 'note-backup')
    return `The backup is made and kept, but the app could not be told (${at}). ${reason}`;
  if (action === 'restore-backup')
    return `Nothing was restored (${at}). ${reason} Nothing was changed.`;
  if (action === 'restore-apply')
    return `The restore stopped (${at}). ${reason} The step "Say how things stand" says what to do now.`;
  if (at === BEFORE_PAUSE) return `The release did not begin (${at}). ${reason}`;
  return `Recovery failed during ${at}. ${reason} Maintenance is not automatically resumed. Use Maintenance status; do not assume writers are enabled or drained.`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const diagnostics = await mkdtemp(
    join(process.env.RUNNER_TEMP ?? tmpdir(), 'passbook-recovery-'),
  );
  const stdout = process.stdout.write,
    stderr = process.stderr.write;
  const quiet = ((
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | (() => void),
    callback?: () => void,
  ) => {
    appendFileSync(
      join(diagnostics, 'library.private'),
      typeof chunk === 'string'
        ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8')
        : chunk,
    );
    if (typeof encoding === 'function') encoding();
    else callback?.();
    return true;
  }) as typeof process.stdout.write;
  process.stdout.write = quiet;
  process.stderr.write = quiet;
  run(process.argv[2] ?? '')
    .catch((error: unknown) => {
      // NEVER print an exception: provider/SQL/archive errors can contain private data.
      const reason =
        error instanceof RecoveryError
          ? error.message
          : 'The operation did not complete; private diagnostic details were not published.';
      publicError(`::error::${failure(process.argv[2] ?? '', phase, reason)}\n`);
      process.exitCode = 1;
    })
    .finally(async () => {
      process.stdout.write = stdout;
      process.stderr.write = stderr;
      await rm(diagnostics, { recursive: true, force: true });
    });
}
