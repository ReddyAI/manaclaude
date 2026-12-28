import type { Hono } from 'hono';
import { z } from 'zod';
import {
  PROBLEM_KINDS,
  PROBLEM_LIMITS,
  PROBLEM_SHAPES,
  safeMessage,
  type Problem,
  type ProblemReport,
  type ProblemSaved,
  type ProblemsResponse,
} from '@manaclaude/shared';
import type { Env } from '../env';
import { getProblem, listProblems, saveProblem } from '../problems/store';
import { badRequest, notFound } from '../util/errors';

/**
 * Crash and error reports of the app (Status, "Problems"). What could hold something of
 * yours is refused, so a report can't bring it in even if the app had a fault.
 */

type AppEnv = { Bindings: Env };

const { name, place, page, what, version } = PROBLEM_SHAPES;
const reportSchema = z.strictObject({
  id: z.string().regex(/^[\w-]{8,64}$/),
  kind: z.enum(PROBLEM_KINDS.filter((k) => k !== 'worker') as [ProblemReport['kind']]),
  at: z.iso.datetime(),
  name: z.string().regex(name),
  message: z
    .string()
    .refine((m) => safeMessage(m) === m)
    .nullable(),
  places: z.array(z.string().regex(place)).max(PROBLEM_LIMITS.places),
  parts: z.array(z.string().regex(place)).max(PROBLEM_LIMITS.parts),
  page: z.string().regex(page),
  times: z.number().int().min(1).max(PROBLEM_LIMITS.times),
  app: z.strictObject({
    version: z.string().regex(version),
    commit: z.string().regex(/^[0-9a-f]{0,40}$/),
  }),
  os: z.string().regex(version),
  steps: z
    .array(
      z.strictObject({
        ago: z.number().min(0),
        did: z.enum(['opened', 'pressed', 'asked', 'left', 'came_back', 'started']),
        what: z.string().regex(what),
        status: z.number().int().min(0).max(599).optional(),
      }),
    )
    .max(PROBLEM_LIMITS.steps),
}) satisfies z.ZodType<ProblemReport>;

export function registerProblemRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;

  app.get('/v1/problems', async (c) =>
    c.json((await listProblems(c.env.DB)) satisfies ProblemsResponse),
  );

  app.get('/v1/problems/:number{[0-9]{1,9}}', async (c) => {
    const problem = await getProblem(c.env.DB, Number(c.req.param('number')));
    if (!problem) throw notFound('That report is gone. They are kept for 90 days.');
    return c.json(problem satisfies Problem);
  });

  app.post('/v1/problems', async (c) => {
    const report = reportSchema.safeParse(await c.req.json().catch(() => null));
    // What is wrong with it isn't said: it could be quoted.
    if (!report.success) throw badRequest('That is not a report.', 'invalid_report');
    const { id, ...rest } = report.data;
    const number = await saveProblem(c.env.DB, { ...rest, same: id, worker: null });
    return c.json({ number } satisfies ProblemSaved, 201);
  });
}
