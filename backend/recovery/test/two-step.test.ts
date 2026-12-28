import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareApi } from '../../deploy/cloudflare.ts';
import { run, turnOffTwoStep } from '../operations.ts';

const migrations = new URL('../../migrations/', import.meta.url);
const AT = '2026-12-27T15:00:00.000Z';
const TABLES = ['two_step', 'two_step_codes', 'devices', 'connection_credentials'];

let db: DatabaseSync;
const rows = () => TABLES.map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()?.n);

/** Cloudflare's own answers for the few calls this makes, from a database on this computer. */
const cloudflare = (path: string, sql?: string) => {
  const ok = (result: unknown) => Response.json({ success: true, result });
  if (path.endsWith('/workers/subdomain')) return ok({ subdomain: 'invented' });
  if (path.endsWith('/d1/database')) return ok([{ name: 'manaclaude', uuid: 'invented-db' }]);
  expect(path).toContain('/d1/database/invented-db/query');
  return ok(
    sql!.split('; ').map((statement) => ({ success: true, results: db.prepare(statement).all() })),
  );
};

/** GitHub's answers about the run, with or without a recorded approval. */
function answer(approved: boolean) {
  return vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const { host, pathname } = new URL(input instanceof Request ? input.url : input);
    if (host === 'api.cloudflare.com')
      return Promise.resolve(
        cloudflare(
          pathname,
          init?.body ? (JSON.parse(init.body as string) as { sql: string }).sql : undefined,
        ),
      );
    const json = pathname.endsWith('/git/ref/heads/main')
      ? { object: { sha: 'a'.repeat(40) } }
      : pathname.endsWith('/approvals')
        ? approved
          ? [
              {
                state: 'approved',
                user: { login: 'ReddyAI' },
                environments: [{ name: 'production-migrations' }],
              },
            ]
          : []
        : {
            protection_rules: [
              { type: 'required_reviewers', reviewers: [{ reviewer: { login: 'ReddyAI' } }] },
            ],
          };
    return Promise.resolve(Response.json(json));
  });
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (const name of readdirSync(migrations).sort())
    db.exec(readFileSync(new URL(name, migrations), 'utf8'));
  db.exec(`
    INSERT INTO two_step (id, turned_on_at, last_step) VALUES (1, '${AT}', 5);
    INSERT INTO two_step_codes (code_hash) VALUES ('one'), ('two');
    INSERT INTO devices VALUES ('dev_1', 'hash', 'Pixel 9', '${AT}', '${AT}');
    INSERT INTO connection_credentials VALUES
      ('two_step', 'iv', 'sealed', '${AT}'),
      ('two_step_new', 'iv', 'sealed', '${AT}'),
      ('con_invented_bank', 'iv', 'sealed', '${AT}');`);
  vi.stubEnv('GITHUB_REF', 'refs/heads/main');
  vi.stubEnv('GITHUB_EVENT_NAME', 'workflow_dispatch');
  vi.stubEnv('GITHUB_REPOSITORY', 'invented/passbook');
  vi.stubEnv('GITHUB_SHA', 'a'.repeat(40));
  vi.stubEnv('CLOUDFLARE_API_TOKEN', 'invented-token');
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'invented-account');
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the workflow "Turn off two-step sign-in"', () => {
  it('leaves nothing of it, and every bank login as it was', async () => {
    vi.stubGlobal('fetch', answer(true));
    await run('two-step-off');
    expect(rows()).toEqual([0, 0, 0, 1]);
    expect(db.prepare('SELECT connection_id FROM connection_credentials').get()).toEqual({
      connection_id: 'con_invented_bank',
    });
    // A second time there is nothing to do, which is no failure.
    const api = new CloudflareApi('invented-token', 'invented-account', answer(true));
    expect(await turnOffTwoStep(api, 'invented-db')).toBe(false);
    // Once, in the record of changes.
    expect(db.prepare('SELECT who, by_name, what, kind FROM change_log').all()).toEqual([
      { who: 'outside', by_name: 'GitHub', what: 'turned_off', kind: 'sign_in' },
    ]);
  });

  it('works on a database from before the record of changes', async () => {
    db.exec('DROP TABLE change_log');
    const api = new CloudflareApi('invented-token', 'invented-account', answer(true));
    expect(await turnOffTwoStep(api, 'invented-db')).toBe(true);
    expect(rows()).toEqual([0, 0, 0, 1]);
  });

  it('changes nothing without the recorded approval, or from another branch', async () => {
    vi.stubGlobal('fetch', answer(false));
    await expect(run('two-step-off')).rejects.toThrow('no recorded Sankar approval');
    vi.stubEnv('GITHUB_REF', 'refs/heads/other');
    vi.stubGlobal('fetch', answer(true));
    await expect(run('two-step-off')).rejects.toThrow('manual workflow on main');
    expect(rows()).toEqual([1, 2, 1, 3]);
  });

  it('says so when the backend is from before it', async () => {
    db.exec('DROP TABLE two_step');
    const api = new CloudflareApi('invented-token', 'invented-account', answer(true));
    await expect(turnOffTwoStep(api, 'invented-db')).rejects.toThrow('from before two-step');
  });
});
