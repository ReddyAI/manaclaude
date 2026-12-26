import { AI_SERVICE_NAMES, type AiProvider } from '@manaclaude/shared';
import { AiGarbledError, AiNotAllowedError, AiUnavailableError } from './types';

/**
 * Why an AI service gave no answer, in words that say what to do about it.
 * Nothing the service wrote is quoted: its message can repeat the request.
 */

const name = (provider: AiProvider): string =>
  provider === 'openai_compatible' ? 'The AI service' : AI_SERVICE_NAMES[provider];

export function refused(
  provider: AiProvider,
  status: number,
  noCredit = false,
): AiUnavailableError {
  const who = name(provider);
  if (noCredit || status === 402)
    return new AiUnavailableError(
      `${who} says the account behind this key has no credit left. Add some there, then try again.`,
    );
  if (status === 401)
    return new AiUnavailableError(`${who} didn't accept the key. Add it again in Settings, AI.`);
  if (status === 403)
    return new AiUnavailableError(`${who} doesn't let this key do that. Check what it may do.`);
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
      `${who} has trouble of its own right now. Try again in a minute.`,
    );
  return new AiUnavailableError(`${who} could not answer (HTTP ${status}).`);
}

/** The same for a question paid by a ChatGPT plan. OpenAI has codes of its own for those. */
export function planRefused(status: number, code: string): AiUnavailableError {
  if (code.endsWith('individual_usage_limit_exceeded'))
    return new AiUnavailableError(
      'The limit your ChatGPT workspace gives each person is used up for now.',
    );
  if (code.endsWith('usage_limit_exceeded'))
    return new AiUnavailableError(
      "Your ChatGPT plan's limit is used up for now. ChatGPT's settings, Usage, show when there is more.",
    );
  if (code.endsWith('not_eligible'))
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
      'ChatGPT no longer takes this link. Link it again in Settings, AI.',
    );
  if (status === 404 || code.includes('model'))
    return new AiUnavailableError(
      "Your plan doesn't offer the picked model. Pick another in Settings, AI.",
    );
  if (status === 429)
    return new AiUnavailableError(
      'ChatGPT limits how often it may be asked, and that was reached. Try again in a minute.',
    );
  if (status === 403) return new AiUnavailableError("ChatGPT doesn't let this link do that.");
  return refused('chatgpt_plan', status);
}

export const planNotLinked = () =>
  new AiUnavailableError("Your ChatGPT plan isn't linked. Link it in Settings, AI.");

export const planEnded = () =>
  new AiUnavailableError(
    'The link with your ChatGPT plan has ended. Link it again in Settings, AI.',
  );

export const declined = (provider: AiProvider) =>
  new AiUnavailableError(`${name(provider)} declined this request.`);

/** What it thinks counts as output, so a long thought can leave no room for the answer. */
export const ranOut = (provider: AiProvider) =>
  new AiUnavailableError(
    `${name(provider)} ran out of room before it finished. Less thinking in Settings, AI, helps.`,
  );

export const noText = (provider: AiProvider) =>
  new AiUnavailableError(`${name(provider)} returned no text.`);

const tryLater = (provider: AiProvider) => `${name(provider)} could not answer. Try again later.`;

export const noAnswer = (provider: AiProvider) => new AiUnavailableError(tryLater(provider));

export const garbled = (provider: AiProvider) => new AiGarbledError(tryLater(provider));

export const noKey = (provider: AiProvider) =>
  new AiUnavailableError(
    provider === 'openai_compatible'
      ? 'The other AI service has no address and key yet. Add them in Settings, AI.'
      : `No key is saved for ${name(provider)}. Add one in Settings, AI.`,
  );
