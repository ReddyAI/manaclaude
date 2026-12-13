import { z } from 'zod';
import type { Env } from '../env';
import { actionKey, reserveAction } from '../services/external-actions';
import { ApiError } from '../util/errors';

const redirect = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((text) => {
    const url = URL.parse(text);
    if (!url || url.username || url.password || text.includes('#') || /[\s\\]/.test(text))
      return false;
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    );
  }, 'Use an HTTPS redirect or local HTTP address without credentials or a fragment.');

export const registrationSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    redirectUris: z
      .array(redirect)
      .min(1)
      .max(5)
      .refine(
        (uris) => new Set(uris.map((uri) => URL.parse(uri)?.href)).size === uris.length,
        'Use distinct redirects.',
      ),
    idempotencyKey: actionKey,
  })
  .strict();

export async function oauthOperation<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch {
    throw new ApiError(
      503,
      'oauth_unavailable',
      'Unable to confirm the change. Refresh connected assistants before trying again.',
    );
  }
}

export async function registerAssistant(
  env: Env,
  input: z.infer<typeof registrationSchema>,
  now: Date,
) {
  const oauth = env.OAUTH_PROVIDER;
  if (!oauth) throw new ApiError(503, 'not_configured', 'OAuth is not available.');
  const { name, redirectUris, idempotencyKey } = input;
  const claim = await reserveAction(
    env.DB,
    'mcp_register',
    idempotencyKey,
    [name, redirectUris],
    now,
  );
  if (claim?.replay !== undefined) {
    const clientId = claim.replay;
    if (!(await oauthOperation(() => oauth.lookupClient(clientId))))
      throw new ApiError(
        409,
        'client_missing',
        'This client is no longer available. Check connected assistants before creating another.',
      );
    return { clientId, clientSecret: null, replayed: true };
  }
  const created = await oauthOperation(() =>
    oauth.createClient({
      clientName: name,
      redirectUris,
      tokenEndpointAuthMethod: 'client_secret_post',
      grantTypes: ['authorization_code', 'refresh_token'],
      responseTypes: ['code'],
    }),
  );
  if (!created.clientId || !created.clientSecret)
    throw new ApiError(
      503,
      'oauth_unavailable',
      'Registration was not confirmed. Check connected assistants.',
    );
  await claim?.complete(created.clientId).run();
  return {
    clientId: created.clientId,
    clientSecret: created.clientSecret,
    ...(claim ? { replayed: false } : {}),
  };
}
