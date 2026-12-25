import { AI_SERVICE_NAMES, type AiProvider } from '@manaclaude/shared';
import { AiGarbledError, AiUnavailableError } from './types';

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
