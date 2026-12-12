import { execFile } from 'node:child_process';
import { canonical, RecoveryError } from './data.ts';

/** Runs git with the given arguments and resolves with its trimmed standard output. */
export type Git = (args: string[]) => Promise<string>;

export function gitIn(cwd: string): Git {
  return (args) =>
    new Promise((yes, no) =>
      execFile('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
        error ? no(new RecoveryError('A git command failed.')) : yes(stdout.trim()),
      ),
    );
}

const MIGRATIONS = 'backend/migrations/';

/**
 * Files whose content decides how the maintenance gate behaves and which
 * bindings it gets. The Worker installed on first release must carry the same
 * ones as main, because main's recovery tooling drives that Worker.
 */
export const GATE_FILES = ['backend/src/maintenance.ts', 'backend/wrangler.toml'] as const;

/** Oldest first-parent commits looked at; main has far fewer between releases. */
const MAX_COMMITS = 2000;

export async function migrationsAt(git: Git, commit: string): Promise<string[]> {
  const listing = await git(['ls-tree', '--name-only', commit, MIGRATIONS]);
  return listing
    .split('\n')
    .map((path) => path.slice(MIGRATIONS.length))
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

async function blob(git: Git, commit: string, path: string) {
  try {
    return await git(['rev-parse', `${commit}:${path}`]);
  } catch {
    return '';
  }
}

export interface InstallSource {
  /** The commit whose Worker the first release installs. */
  commit: string;
  /** main's commit this run started from. */
  head: string;
  /** Migrations on main that production has not applied yet, oldest first. */
  pending: string[];
}

/**
 * Chooses the Worker source for the first maintenance installation.
 *
 * The first installation must not apply migrations, so it cannot deploy code
 * that needs a newer database than production has. When main's migrations are
 * exactly production's journal, that is main itself. When main has added
 * migrations since the last release, it is the newest commit on main's
 * first-parent history whose migrations are exactly the journal, provided it
 * carries main's maintenance gate unchanged. The release after it then backs
 * up, applies the pending migrations with approval and deploys main.
 */
export async function installSource(git: Git, journal: string[]): Promise<InstallSource> {
  const head = await git(['rev-parse', 'HEAD']);
  const headNames = await migrationsAt(git, head);
  if (canonical(journal) === canonical(headNames)) return { commit: head, head, pending: [] };
  if (
    journal.length >= headNames.length ||
    canonical(headNames.slice(0, journal.length)) !== canonical(journal)
  )
    throw new RecoveryError(
      "Production's applied migrations are not an earlier part of main's migration list; nothing was installed.",
    );
  const gate = await Promise.all(GATE_FILES.map((path) => blob(git, head, path)));
  const commits = (
    await git(['rev-list', '--first-parent', `--max-count=${MAX_COMMITS}`, head])
  ).split('\n');
  for (const commit of commits) {
    const names = await migrationsAt(git, commit);
    if (names.length < journal.length) break;
    if (canonical(names) !== canonical(journal)) continue;
    const found = await Promise.all(GATE_FILES.map((path) => blob(git, commit, path)));
    if (canonical(found) !== canonical(gate))
      throw new RecoveryError(
        "The newest main commit that matches production's database has a different maintenance gate; nothing was installed.",
      );
    return { commit, head, pending: headNames.slice(journal.length) };
  }
  throw new RecoveryError(
    "No commit on main matches production's applied migrations; nothing was installed.",
  );
}
