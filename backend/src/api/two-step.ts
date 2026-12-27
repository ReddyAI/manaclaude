import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type {
  BackupCodesResponse,
  ConnectDeviceResponse,
  TwoStepOnResponse,
  TwoStepSetup,
  TwoStepStatus,
} from '@manaclaude/shared';
import type { Env } from '../env';
import type { AppDeps } from './app';
import {
  connectDevice,
  replaceBackupCodes,
  setUp,
  signOutDevice,
  turnOff,
  turnOn,
  twoStepStatus,
} from '../services/two-step';
import { badRequest } from '../util/errors';

/**
 * Two-step sign-in and the devices that connected (services/two-step.ts). The
 * token check in app.ts lets APP_API_TOKEN through to CONNECT_PATH alone while
 * it is on; everything else here is asked with a device's own token.
 */

export const CONNECT_PATH = '/v1/two-step/connect';

type AppEnv = { Bindings: Env; Variables: { deps: AppDeps; device?: string } };
type C = Context<AppEnv>;

const code = z.string().trim().min(1, 'Type a code.').max(40);
const deviceName = z
  .string()
  .transform((name) =>
    name
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60),
  )
  .refine((name) => name !== '', 'Name this device.');
const withDevice = z.object({ code, deviceName }).strict();
const withCode = z.object({ code }).strict();

async function parse<T extends z.ZodTypeAny>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw badRequest(
    issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid body.',
    'invalid_body',
  );
}

export function registerTwoStepRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;
  const now = (c: C) => c.get('deps').now?.() ?? new Date();
  const status = (c: C): Promise<TwoStepStatus> => twoStepStatus(c.env.DB, c.get('device') ?? null);

  app.get('/v1/two-step', async (c) => c.json(await status(c)));

  app.post('/v1/two-step/setup', async (c) =>
    c.json((await setUp(c.env)) satisfies TwoStepSetup, 201),
  );

  app.post('/v1/two-step/on', async (c) => {
    const { token, device, backupCodes } = await turnOn(c.env, await parse(c, withDevice), now(c));
    return c.json({
      token,
      backupCodes,
      status: await twoStepStatus(c.env.DB, device),
    } satisfies TwoStepOnResponse);
  });

  app.post(CONNECT_PATH, async (c) =>
    c.json(
      (await connectDevice(
        c.env,
        await parse(c, withDevice),
        now(c),
      )) satisfies ConnectDeviceResponse,
      201,
    ),
  );

  app.post('/v1/two-step/off', async (c) => {
    await turnOff(c.env, (await parse(c, withCode)).code, now(c));
    return c.json(await status(c));
  });

  app.post('/v1/two-step/backup-codes', async (c) => {
    const backupCodes = await replaceBackupCodes(c.env, (await parse(c, withCode)).code, now(c));
    return c.json({ backupCodes, status: await status(c) } satisfies BackupCodesResponse);
  });

  app.delete('/v1/two-step/devices/:id', async (c) => {
    const id = c.req.param('id');
    // "this" is for a device whose token is about to be forgotten.
    await signOutDevice(c.env.DB, id === 'this' ? (c.get('device') ?? id) : id);
    return c.json(await status(c));
  });
}
