import type { Hono } from 'hono';
import { z } from 'zod';
import { CHANGE_KINDS, CHANGE_WHO, type ChangesResponse } from '@manaclaude/shared';
import type { Env } from '../env';
import { listChanges } from '../changes/list';
import { badRequest } from '../util/errors';

/** The record of changes (changes/record.ts): what Activity and a transaction's History show. */

type AppEnv = { Bindings: Env };

const query = z.object({
  before: z.coerce.number().int().positive().optional(),
  who: z.enum(CHANGE_WHO as [string, ...string[]]).optional(),
  /** One, or several with commas between them. */
  kind: z
    .string()
    .transform((kinds) => kinds.split(','))
    .pipe(z.array(z.enum(CHANGE_KINDS as [string, ...string[]])))
    .optional(),
  item: z.string().min(1).max(200).optional(),
  q: z.string().max(100).optional(),
});

export function registerChangeRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;
  app.get('/v1/changes', async (c) => {
    const asked = query.safeParse(c.req.query());
    if (!asked.success) throw badRequest('That filter is not known.', 'invalid_query');
    const { kind: kinds, ...rest } = asked.data;
    return c.json((await listChanges(c.env.DB, { ...rest, kinds })) satisfies ChangesResponse);
  });
}
