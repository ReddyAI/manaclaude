import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitIn, installSource, migrationsAt } from '../source.ts';

// A throwaway git repository with invented migrations and gate files.
let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
function write(path: string, text: string) {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
}
function commit(message: string) {
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}
function migration(name: string) {
  write(`backend/migrations/${name}`, `-- ${name}\n`);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'install-source-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  migration('0001_init.sql');
  migration('0002_more.sql');
  write('backend/src/maintenance.ts', 'export const gate = 1;\n');
  write('backend/wrangler.toml', 'name = "worker"\n');
  write('backend/src/app.ts', 'export const v = 1;\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('installSource: the Worker the first maintenance installation deploys', () => {
  it('uses main itself when production has every migration', async () => {
    const head = commit('start');
    const chosen = await installSource(gitIn(dir), ['0001_init.sql', '0002_more.sql']);
    expect(chosen).toEqual({ commit: head, head, pending: [] });
  });

  it('uses the newest main commit whose migrations match production when main has newer ones', async () => {
    commit('start');
    write('backend/src/app.ts', 'export const v = 2;\n');
    const matching = commit('app change without a migration');
    migration('0003_new.sql');
    commit('first pending migration');
    write('backend/src/app.ts', 'export const v = 3;\n');
    migration('0004_newer.sql');
    const head = commit('second pending migration');

    const chosen = await installSource(gitIn(dir), ['0001_init.sql', '0002_more.sql']);
    expect(chosen).toEqual({
      commit: matching,
      head,
      pending: ['0003_new.sql', '0004_newer.sql'],
    });
    expect(await migrationsAt(gitIn(dir), matching)).toEqual(['0001_init.sql', '0002_more.sql']);
  });

  it('follows main through merge commits, not commits inside merged branches', async () => {
    commit('start');
    git('checkout', '-q', '-b', 'feature');
    migration('0003_new.sql');
    commit('feature adds a migration');
    git('checkout', '-q', 'main');
    write('backend/src/app.ts', 'export const v = 2;\n');
    const matching = commit('main moves on');
    git('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
    const head = git('rev-parse', 'HEAD');

    const chosen = await installSource(gitIn(dir), ['0001_init.sql', '0002_more.sql']);
    expect(chosen.commit).toBe(matching);
    expect(chosen.head).toBe(head);
    expect(chosen.pending).toEqual(['0003_new.sql']);
  });

  it('refuses when that commit has a different maintenance gate than main', async () => {
    commit('start');
    write('backend/src/maintenance.ts', 'export const gate = 2;\n');
    migration('0003_new.sql');
    commit('gate changed with a migration');
    await expect(installSource(gitIn(dir), ['0001_init.sql', '0002_more.sql'])).rejects.toThrow(
      /different maintenance gate/,
    );
  });

  it('refuses when production has a migration main does not', async () => {
    commit('start');
    await expect(
      installSource(gitIn(dir), ['0001_init.sql', '0002_more.sql', '0009_elsewhere.sql']),
    ).rejects.toThrow(/not an earlier part/);
    await expect(installSource(gitIn(dir), ['0002_more.sql'])).rejects.toThrow(
      /not an earlier part/,
    );
  });

  it("refuses when no main commit has exactly production's migrations", async () => {
    migration('0003_new.sql');
    migration('0004_newer.sql');
    commit('start with four migrations');
    await expect(
      installSource(gitIn(dir), ['0001_init.sql', '0002_more.sql', '0003_new.sql']),
    ).rejects.toThrow(/No commit on main/);
  });
});
