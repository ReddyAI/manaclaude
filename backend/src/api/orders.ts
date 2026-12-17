import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { parseDateWithFormat } from '@manaclaude/shared';
import type { Env } from '../env';
import type { AppDeps } from './app';
import {
  applyOrder,
  deleteOrder,
  dismissOrder,
  importOrders,
  listOrders,
  matchOrder,
} from '../services/orders';
import { badRequest } from '../util/errors';
import { nowIso } from '../util/ids';

/**
 * Shop orders (v1: Amazon's order-history export, read on the phone). The app
 * sends the orders; the Worker matches them to charges and can split a charge
 * by item. See docs/handoff/claude-log.md, "Amazon orders".
 */

type AppEnv = { Bindings: Env; Variables: { deps: AppDeps } };
type C = Context<AppEnv>;

export const MAX_ORDERS_PER_IMPORT = 2000;

async function parse<T extends z.ZodTypeAny>(c: C, schema: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw badRequest('Send a JSON body.');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badRequest(
      issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid body.',
      'invalid_body',
    );
  }
  return parsed.data;
}

const date = z
  .string()
  .refine((s) => parseDateWithFormat(s, 'YYYY-MM-DD') === s, 'Use a real date as YYYY-MM-DD.');
const positive = z
  .number()
  .int()
  .positive()
  .refine((n) => Number.isSafeInteger(n), 'Must be whole minor units.');
const nonNegative = z
  .number()
  .int()
  .nonnegative()
  .refine((n) => Number.isSafeInteger(n), 'Must be whole minor units.');

const orderSchema = z
  .object({
    externalOrderId: z.string().trim().min(1).max(100),
    orderedOn: date,
    total: positive,
    currency: z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code.'),
    items: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(500),
            quantity: z.number().int().min(1).max(100_000),
            amount: nonNegative,
            shippedOn: date.nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(500),
    shipments: z
      .array(z.object({ chargedOn: date, amount: positive }).strict())
      .max(100)
      .optional(),
  })
  .strict();

const importSchema = z
  .object({
    source: z.literal('amazon'),
    orders: z
      .array(orderSchema)
      .max(MAX_ORDERS_PER_IMPORT, `Send at most ${MAX_ORDERS_PER_IMPORT} orders at a time.`),
  })
  .strict();

export function registerOrderRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;

  app.post('/v1/orders/import', async (c) => {
    const b = await parse(c, importSchema);
    const now = nowIso(c.get('deps').now?.());
    return c.json(await importOrders(c.env.DB, b.source, b.orders, now));
  });

  app.get('/v1/orders', async (c) => c.json(await listOrders(c.env.DB, c.req.query())));

  app.delete('/v1/orders/:id', async (c) => {
    await deleteOrder(c.env.DB, c.req.param('id'));
    return c.json({ ok: true });
  });

  app.post('/v1/orders/:id/match', async (c) => {
    const b = await parse(c, z.object({ transactionId: z.string().min(1).max(200) }).strict());
    return c.json({ order: await matchOrder(c.env.DB, c.req.param('id'), b.transactionId) });
  });

  app.post('/v1/orders/:id/dismiss', async (c) =>
    c.json({ order: await dismissOrder(c.env.DB, c.req.param('id')) }),
  );

  app.post('/v1/orders/:id/apply', async (c) =>
    c.json(await applyOrder(c.env.DB, c.req.param('id'))),
  );
}
