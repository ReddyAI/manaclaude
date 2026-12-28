/**
 * Update notices, from GitHub's public API for this repository (no sign-in,
 * no token; GitHub allows 60 such calls an hour from one address). Only
 * commit ids go out; nothing of the person's. While the repository is private
 * GitHub answers "not found" to all of them, so the app says that and links
 * to the pages you see when you are signed in.
 *
 * - The app: is the newest Android APK built from main newer than this one?
 * - The Worker: does main have commits the running Worker was not released from?
 */

export const REPOSITORY = 'ReddyAI/manaclaude';
const API = `https://api.github.com/repos/${REPOSITORY}`;
const PAGES = `https://github.com/${REPOSITORY}`;

/** The page of one run of a workflow, where its files are. */
export const runPage = (run: string) => `${PAGES}/actions/runs/${run}`;

/** The commit this build was made from: baked in by the Android and Deploy workflows. */
export const BUILD_COMMIT = (process.env.EXPO_PUBLIC_BUILD_COMMIT ?? '').trim();

/** `url` is a page that answers it once you are signed in to GitHub. */
export type Unknown = { kind: 'unknown'; reason: string; url?: string };

export type AppUpdate =
  | { kind: 'current' }
  /** Web only: the page is older than the Worker's last Deploy. */
  | { kind: 'reload' }
  | { kind: 'newer'; sha: string; date: string; url: string }
  | Unknown;

export type WorkerUpdate =
  { kind: 'current' } | { kind: 'behind'; commits: number; url: string } | Unknown;

export interface UpdateCheck {
  app: AppUpdate;
  worker: WorkerUpdate;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const UNREACHABLE = 'Could not reach GitHub to check. Try again later.';

class Unreachable extends Error {}

/** A GitHub answer, null for "not found" (a commit GitHub does not have). */
async function get<T>(fetchFn: Fetch, path: string): Promise<T | null> {
  let res: Response;
  try {
    res = await fetchFn(`${API}${path}`, { headers: { Accept: 'application/vnd.github+json' } });
  } catch {
    throw new Unreachable();
  }
  if (res.status === 404 || res.status === 422) return null;
  if (!res.ok) throw new Unreachable();
  return (await res.json()) as T;
}

interface Compare {
  status: 'ahead' | 'behind' | 'identical' | 'diverged';
  ahead_by: number;
  html_url: string;
}
interface Runs {
  workflow_runs: { head_sha: string; html_url: string; created_at: string }[];
}

async function appUpdate(fetchFn: Fetch, appCommit: string): Promise<AppUpdate> {
  if (!appCommit)
    return {
      kind: 'unknown',
      reason: 'This app was not built by GitHub Actions, so its version is not known.',
    };
  const runs = await get<Runs>(
    fetchFn,
    '/actions/workflows/android.yml/runs?branch=main&event=push&status=success&per_page=1',
  );
  // The workflow is there, so "not found" means GitHub hides the whole repository.
  if (!runs)
    return {
      kind: 'unknown',
      reason:
        'The repository is private, so GitHub does not tell the app about new builds. Sign in to GitHub to see them.',
      url: `${PAGES}/actions/workflows/android.yml?query=branch%3Amain`,
    };
  const newest = runs.workflow_runs[0];
  if (!newest)
    return { kind: 'unknown', reason: 'There is no finished Android build from main yet.' };
  if (newest.head_sha === appCommit) return { kind: 'current' };
  const compare = await get<Compare>(fetchFn, `/compare/${appCommit}...${newest.head_sha}`);
  // "behind" or "identical": this app is as new as main's newest build, or newer.
  if (compare && (compare.status === 'behind' || compare.status === 'identical'))
    return { kind: 'current' };
  return {
    kind: 'newer',
    sha: newest.head_sha,
    date: newest.created_at.slice(0, 10),
    url: newest.html_url,
  };
}

async function workerUpdate(fetchFn: Fetch, workerCommit: string | null): Promise<WorkerUpdate> {
  if (!workerCommit)
    return { kind: 'unknown', reason: 'The backend did not say which commit it runs.' };
  const compare = await get<Compare>(fetchFn, `/compare/${workerCommit}...main`);
  if (!compare) {
    if (await get(fetchFn, ''))
      return { kind: 'unknown', reason: 'GitHub does not know the commit the backend runs.' };
    return {
      kind: 'unknown',
      reason:
        'The repository is private, so GitHub does not tell the app which changes your backend is missing. Sign in to GitHub to see them.',
      url: `${PAGES}/compare/${workerCommit}...main`,
    };
  }
  if (compare.ahead_by > 0 && (compare.status === 'ahead' || compare.status === 'diverged'))
    return { kind: 'behind', commits: compare.ahead_by, url: compare.html_url };
  return { kind: 'current' };
}

/**
 * At most four calls. On the web the app comes with each Deploy, so it only
 * has to match the Worker; GitHub is asked about the Worker alone.
 */
export async function checkUpdates(
  input: { appCommit: string; workerCommit: string | null; web: boolean },
  fetchFn: Fetch = (url, init) => fetch(url, init),
): Promise<UpdateCheck> {
  const guard = async <T extends { kind: string }>(run: () => Promise<T>) => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof Unreachable) return { kind: 'unknown', reason: UNREACHABLE } as const;
      throw e;
    }
  };
  const [app, worker] = await Promise.all([
    input.web
      ? Promise.resolve<AppUpdate>(
          input.appCommit && input.workerCommit && input.appCommit !== input.workerCommit
            ? { kind: 'reload' }
            : { kind: 'current' },
        )
      : guard(() => appUpdate(fetchFn, input.appCommit)),
    guard(() => workerUpdate(fetchFn, input.workerCommit)),
  ]);
  return { app, worker };
}

export const shortSha = (sha: string) => sha.slice(0, 7);
