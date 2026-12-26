import { AI_SERVICE_NAMES, aiModelName, type AiProvider } from '@manaclaude/shared';
import { AiGarbledError, AiNotAllowedError, AiUnavailableError } from './types';

/**
 * Why an AI service gave no answer, in words that say what to do about it.
 * No sentence the service wrote is quoted: it can repeat the request. Its short
 * names for what was wrong are, so that a picture of the screen says enough.
 */

/** What a service in OpenAI's language says about a request it turned down. */
export interface Problem {
  message?: string;
  param?: string | null;
  code?: string | null;
  type?: string | null;
}

const name = (provider: AiProvider): string =>
  provider === 'openai_compatible' ? 'The AI service' : AI_SERVICE_NAMES[provider];

/** " (HTTP 400, unsupported_parameter, text.format)". Anything that isn't a short name is left out. */
function because(...parts: unknown[]): string {
  const said = parts.filter(
    (p) => typeof p === 'string' && /^(HTTP \d+|\d+ letters|[\w./+[\]-]{1,60})$/.test(p),
  );
  return said.length ? ` (${said.join(', ')})` : '';
}

export function refused(
  provider: AiProvider,
  status: number,
  problem: Problem = {},
): AiUnavailableError {
  const who = name(provider);
  const why = because(`HTTP ${status}`, problem.code || problem.type, problem.param);
  if (problem.code === 'insufficient_quota' || status === 402)
    return new AiUnavailableError(
      `${who} says the account behind this key has no credit left. Add some there, then try again.`,
    );
  if (status === 401)
    return new AiUnavailableError(`${who} didn't accept the key. Add it again in Settings, AI.`);
  if (status === 403)
    return new AiUnavailableError(
      `${who} doesn't let this key do that. Check what it may do${why}.`,
    );
  if (status === 404)
    return new AiUnavailableError(
      `${who} doesn't offer the picked model to this key. Pick another in Settings, AI.`,
    );
  if (status === 429)
    return new AiUnavailableError(
      `${who} limits how often this key may ask, and it was reached. Try again in a minute.`,
    );
  if (status >= 500)
    return new AiUnavailableError(
      `${who} has trouble of its own right now${why}. Try again in a minute.`,
    );
  return new AiUnavailableError(`${who} could not answer${why}.`);
}

/** The same for a question paid by a ChatGPT plan. OpenAI has codes of its own for those. */
export function planRefused(status: number, problem: Problem): AiUnavailableError {
  const code = problem.code || problem.type || '';
  if (code.endsWith('individual_usage_limit_exceeded'))
    return new AiUnavailableError(
      'The limit your ChatGPT workspace gives each person is used up for now.',
      'plan_limit',
    );
  if (/usage_limit_(exceeded|reached)$/.test(code))
    return new AiUnavailableError(
      "Your ChatGPT plan's limit is used up for now. ChatGPT's settings, Usage, show when there is more. If they show some left, unlink ChatGPT here and link it again.",
      'plan_limit',
    );
  if (code.endsWith('not_eligible') || code === 'usage_not_included')
    return new AiNotAllowedError(
      'This ChatGPT account has no plan that other apps may use. Plus and Pro have it.',
    );
  if (code.includes('scope') || code.endsWith('route_not_supported'))
    return new AiNotAllowedError(
      "OpenAI doesn't let this link use your plan. Link it again in Settings, AI, and allow it.",
    );
  if (code.endsWith('_unavailable'))
    return new AiUnavailableError(
      "ChatGPT couldn't look up your plan just now. Try again in a minute.",
    );
  if (status === 401)
    return new AiUnavailableError(
      `ChatGPT no longer takes this link${because(code)}. Link it again in Settings, AI.`,
    );
  if (status === 404 || code.includes('model'))
    return new AiUnavailableError(
      "Your plan doesn't offer the picked model. Pick another in Settings, AI.",
    );
  if (status === 429 || code === 'rate_limit_exceeded')
    return new AiUnavailableError(
      'ChatGPT limits how often it may be asked, and that was reached. Try again in a minute.',
    );
  if (status === 403)
    return new AiUnavailableError(
      `ChatGPT doesn't let this link do that${because('HTTP 403', code, problem.param)}.`,
    );
  return refused('chatgpt_plan', status, problem);
}

/** Cloudflare's own reasons, from the number its error starts with. null: it gave none. */
export function cloudflareRefused(model: string, error: unknown): AiUnavailableError | null {
  const said = error instanceof Error ? error.message : '';
  const code = /(?:^|\s)([3-9]\d{3}): /.exec(said)?.[1];
  const who = aiModelName(model);
  // 4006 stands in no list of theirs, but comes for the same thing.
  if (code === '3036' || code === '4006' || /daily free allocation/i.test(said))
    return new AiUnavailableError(
      "Cloudflare's free amount for today is used up. There is more after midnight UTC. Until then, you can pick another AI in Settings, AI.",
    );
  switch (code) {
    case undefined:
      return null;
    case '5035':
      return new AiUnavailableError(
        `Cloudflare keeps ${who} for its paid plan now. Pick another model in Settings, AI.`,
      );
    case '5028':
      return new AiUnavailableError(
        `Cloudflare no longer runs ${who}. Pick another model in Settings, AI.`,
      );
    case '5007':
    case '3042':
      return new AiUnavailableError(
        `Cloudflare has no model called ${model}. Pick another in Settings, AI.`,
      );
    case '3040':
      return new AiUnavailableError(
        'Cloudflare has too much to do right now. Try again in a minute.',
      );
    case '3007':
    case '3008':
      return new AiUnavailableError(
        'Cloudflare gave no answer in time. Try again, or pick a faster model in Settings, AI.',
      );
    default:
      return new AiUnavailableError(
        `Cloudflare could not answer${because(code)}. Try again later.`,
      );
  }
}

export const planNotLinked = () =>
  new AiUnavailableError("Your ChatGPT plan isn't linked. Link it in Settings, AI.");

export const planEnded = () =>
  new AiUnavailableError(
    'The link with your ChatGPT plan has ended. Link it again in Settings, AI.',
  );

/** The sign-in ran out, and OpenAI gave no new one for a reason that may pass. */
export const planNotRenewed = (status: number | null, code?: unknown) =>
  new AiUnavailableError(
    `OpenAI could not renew the link with your ChatGPT plan just now${status === null ? '' : because(`HTTP ${status}`, code)}. Try again in a minute.`,
  );

export const planBusy = () =>
  new AiUnavailableError(
    'The link with your ChatGPT plan is being renewed right now. Try again in a minute.',
  );

export const declined = (provider: AiProvider) =>
  new AiUnavailableError(`${name(provider)} declined this request.`);

/** What it thinks counts as output, so a long thought can leave no room for the answer. */
export const ranOut = (provider: AiProvider) =>
  new AiUnavailableError(
    `${name(provider)} ran out of room before it finished. Less thinking in Settings, AI, helps.`,
  );

/** `made` is what it sent in place of text, such as "reasoning". */
export const noText = (provider: AiProvider, ...made: (string | undefined)[]) =>
  new AiUnavailableError(`${name(provider)} returned no text${because(...new Set(made))}.`);

/** It answered with something that is neither JSON nor pieces: another page, or half of one. */
export const unreadable = (provider: AiProvider, status: number, what: string) =>
  new AiUnavailableError(
    `${name(provider)} sent something Passbook can't read${because(`HTTP ${status}`, what)}. Try again in a minute.`,
  );

export const brokeOff = (provider: AiProvider, after: string) =>
  new AiUnavailableError(
    `${name(provider)}'s answer broke off on the way${because(after)}. Try again in a minute.`,
  );

/** What kind of error it was, when that says anything. */
function kindOf(error: unknown): string | undefined {
  const kind = (error as { name?: unknown } | null | undefined)?.name;
  return typeof kind === 'string' && kind !== 'Error' ? kind : undefined;
}

const span = (ms: number) => (ms < 120_000 ? `${ms / 1000} seconds` : `${ms / 60_000} minutes`);

/**
 * Trouble on the way there or back, where no answer came. The error's own words
 * can repeat the request, so at most its kind is named.
 */
export function onTheWay(provider: AiProvider, error: unknown, waited: number): Error {
  if (error instanceof AiUnavailableError) return error;
  const kind = kindOf(error);
  if (kind === 'TimeoutError' || kind === 'AbortError')
    return new AiUnavailableError(
      `${name(provider)} gave no answer in ${span(waited)}. Try again, or pick less thinking in Settings, AI.`,
    );
  return new AiUnavailableError(
    `${name(provider)} could not be reached${because(kind)}. Try again in a minute.`,
  );
}

/** Anything nobody thought of. */
export const noAnswer = (provider: AiProvider, error?: unknown) =>
  new AiUnavailableError(
    `${name(provider)} could not answer${because(kindOf(error))}. Try again later.`,
  );

export const garbled = (provider: AiProvider, text: string) =>
  new AiGarbledError(
    `${name(provider)} answered in another form than Passbook asked for${because(`${text.length} letters`)}. Try again, or pick another model in Settings, AI.`,
  );

export const noKey = (provider: AiProvider) =>
  new AiUnavailableError(
    provider === 'openai_compatible'
      ? 'The other AI service has no address and key yet. Add them in Settings, AI.'
      : `No key is saved for ${name(provider)}. Add one in Settings, AI.`,
  );
