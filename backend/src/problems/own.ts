import { AsyncLocalStorage } from 'node:async_hooks';
import { errorName, placesOf, safeMessage, stackOf } from '@manaclaude/shared';
import { ProviderHttpError } from '@manaclaude/connectors';
import type { Env } from '../env';
import { RatesUnavailable } from '../fx/responses';
import { tracked } from '../maintenance';
import { nowIso } from '../util/ids';
import { saveProblem } from './store';

/**
 * The Worker's own errors that nothing else deals with. They are written down by name
 * and place, never with what a request held: neither here nor in Cloudflare's log.
 */

/** One line for the log. */
export function named(e: unknown): string {
  const said =
    e instanceof ProviderHttpError
      ? `${e.provider} answered ${e.status}`
      : safeMessage(messageOf(e));
  const [place] = placesOf(stackOf(e), 1);
  return [errorName(e), said, place && `at ${place}`].filter(Boolean).join(', ');
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : undefined);

/** Trouble of somebody else's, that is over by itself: only a line in the log. */
const isOutside = (e: unknown) =>
  e instanceof ProviderHttpError ||
  e instanceof RatesUnavailable ||
  messageOf(e) === 'Network connection lost.';

interface Invocation {
  env: Env;
  ctx: ExecutionContext;
}
const current = new AsyncLocalStorage<Invocation>();

/** Everything that goes wrong in `work` can be noted with `noteProblem`, however deep it is. */
export const watched = <T>(env: Env, ctx: ExecutionContext, work: () => T): T =>
  current.run({ env, ctx }, work);

/**
 * Keeps one, and gives its number for the app to show. `where` is the request or the
 * job, without ids. It is a save like any other, so there is none while saving is off;
 * null then, and whenever it doesn't work: this must not make things worse.
 */
export async function noteProblem(e: unknown, where: string): Promise<number | null> {
  console.error(where, named(e));
  if (isOutside(e)) return null;
  const at = nowIso(new Date());
  const name = errorName(e);
  const message = safeMessage(messageOf(e));
  const places = placesOf(stackOf(e));
  try {
    const { env, ctx } = current.getStore()!;
    const number = await tracked(env, ctx, () =>
      saveProblem(env.DB, {
        same: ['worker', at.slice(0, 10), where, name, message ?? '', places[0] ?? ''].join('|'),
        kind: 'worker',
        at,
        name,
        message,
        places,
        parts: [],
        page: where,
        times: 1,
        app: null,
        os: null,
        worker: env.RELEASE_COMMIT ?? null,
        steps: [],
      }),
    );
    return typeof number === 'number' ? number : null;
  } catch {
    return null;
  }
}
