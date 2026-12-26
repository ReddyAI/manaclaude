import type { AiKeySource, AiProvider } from '@manaclaude/shared';
import type { Env } from '../env';
import { deleteCredentials, loadCredentials, saveCredentials } from '../sync/credentials';
import { planAccess } from './plan';
import { AiUnavailableError, type AiDeps } from './types';

/**
 * Keys for AI services, pasted in the app and kept encrypted beside the banks'
 * logins. One saved here is used in place of the one the release put in the
 * Worker's secrets. The app can replace or remove a key, never read it back.
 */

export const KEYED_PROVIDERS = [
  'anthropic',
  'openai',
  'openai_compatible',
  'gemini_paid',
] as const satisfies readonly AiProvider[];

export type KeyedProvider = (typeof KEYED_PROVIDERS)[number];

/** Rows for bank connections start with "conn_", so these can't be taken for one. */
const PREFIX = 'ai-key:';

export const saveAiKey = (env: Env, provider: KeyedProvider, key: string, address?: string) =>
  saveCredentials(
    env,
    PREFIX + provider,
    { key, ...(address ? { address } : {}) },
    { replace: true },
  );

export const forgetAiKey = (env: Env, provider: KeyedProvider) =>
  deleteCredentials(env, PREFIX + provider);

/** The environment with a key put where the release would have put it. */
export function withKey(env: Env, provider: AiProvider, key: string, address?: string): Env {
  switch (provider) {
    case 'anthropic':
      return { ...env, ANTHROPIC_API_KEY: key };
    case 'openai':
      return { ...env, OPENAI_API_KEY: key };
    case 'openai_compatible':
      return { ...env, OPENAI_API_KEY: key, OPENAI_BASE_URL: address ?? env.OPENAI_BASE_URL };
    case 'gemini_paid':
      return { ...env, GEMINI_API_KEY: key };
    case 'chatgpt_plan':
      return { ...env, CHATGPT_PLAN_TOKEN: key };
    case 'workers_ai':
      return env;
  }
}

/** The environment with the key of this service that was saved in the app, or the sign-in of a linked plan. */
export async function withSavedKey(env: Env, provider: AiProvider, deps: AiDeps): Promise<Env> {
  if (provider === 'workers_ai') return env;
  if (provider === 'chatgpt_plan') {
    const { token, usual } = await planAccess(env, deps);
    return { ...withKey(env, provider, token), CHATGPT_PLAN_MODEL: usual };
  }
  let saved: Record<string, string>;
  try {
    saved = await loadCredentials(env, PREFIX + provider);
  } catch {
    // The secret it was encrypted with is another one now.
    throw new AiUnavailableError(
      'The saved AI key can no longer be read. Add it again in Settings, AI.',
    );
  }
  return saved.key ? withKey(env, provider, saved.key, saved.address) : env;
}

const inRelease = (env: Env): Record<AiProvider, boolean> => ({
  workers_ai: Boolean(env.AI),
  anthropic: Boolean(env.ANTHROPIC_API_KEY),
  openai: Boolean(env.OPENAI_API_KEY),
  chatgpt_plan: false,
  openai_compatible: Boolean(env.OPENAI_API_KEY && env.OPENAI_BASE_URL),
  gemini_paid: Boolean(env.GEMINI_API_KEY),
});

/** Which services have what they need, and where their keys are, for the Settings page. */
export async function keyStatus(env: Env): Promise<{
  configured: Record<AiProvider, boolean>;
  keys: Partial<Record<AiProvider, AiKeySource>>;
}> {
  const { results } = await env.DB.prepare(
    'SELECT connection_id AS id FROM connection_credentials WHERE connection_id LIKE ?',
  )
    .bind(`${PREFIX}%`)
    .all<{ id: string }>();
  const saved = new Set(results.map((r) => r.id.slice(PREFIX.length)));
  const configured = inRelease(env);
  const keys: Partial<Record<AiProvider, AiKeySource>> = {};
  for (const provider of KEYED_PROVIDERS) {
    if (saved.has(provider)) keys[provider] = 'app';
    else if (configured[provider]) keys[provider] = 'backend';
    configured[provider] = keys[provider] !== undefined;
  }
  return { configured, keys };
}
