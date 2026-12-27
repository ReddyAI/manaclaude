import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { isSealedPin, PASS_CODE_KINDS, parseDateWithFormat, passBalance } from '@manaclaude/shared';
import type { Pass } from '@manaclaude/shared';
import type { Env } from '../env';
import type { AppDeps } from './app';
import { insertStatement, selectAll, selectOne } from '../db/table';
import { passesTable } from '../db/tables';
import { badRequest, conflict } from '../util/errors';
import { nowIso } from '../util/ids';

/**
 * Gift cards and passes (Accounts, Passes). The app saves a pass whole with
 * PUT under an id it chose, so the same request sent again after a lost
 * answer changes nothing twice and the last save wins. A gift card's spends
 * and top-ups travel inside the pass as `entries`. Its PIN spends its money, so
 * it is only taken sealed by the phone, whose key never comes here. Passes are
 * not part of GET /v1/dataset; the backup, a full export of D1, carries the
 * table, the PINs sealed as they are.
 */

type AppEnv = { Bindings: Env; Variables: { deps: AppDeps } };
type C = Context<AppEnv>;

export const PASS_LIMITS = {
  name: 80,
  merchant: 80,
  code: 500,
  notes: 1000,
  entries: 500,
  entryNote: 200,
  /** Largest amount, in minor units, of a balance or one entry. */
  amount: 100_000_000_000,
} as const;

const ID = /^[A-Za-z0-9_-]{1,100}$/;
// Letters a scanner can read in a Code 128 (set B) barcode: printable ASCII.
const CODE128 = /^[\x20-\x7E]+$/;
// Control characters have no place in a code a cashier scans or reads.
const CONTROL = /[\x00-\x1F\x7F]/;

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

const realDate = z
  .string()
  .refine((s) => parseDateWithFormat(s, 'YYYY-MM-DD') === s, 'Use a real date as YYYY-MM-DD.');
const amount = z
  .number()
  .int()
  .refine((n) => Math.abs(n) <= PASS_LIMITS.amount, 'Amount is too large.');
/** Optional text: trimmed, and empty means none. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((s) => (s ? s : null));

const entrySchema = z
  .object({
    id: z.string().regex(ID, 'Use letters, digits, _ and - only.'),
    date: realDate,
    amount: amount.refine((n) => n !== 0, 'Must not be 0.'),
    note: optionalText(PASS_LIMITS.entryNote),
  })
  .strict();

export const passBodySchema = z
  .object({
    kind: z.enum(['gift_card', 'membership', 'loyalty', 'ticket', 'other']),
    name: z.string().trim().min(1).max(PASS_LIMITS.name),
    merchant: optionalText(PASS_LIMITS.merchant),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code.')
      .nullable(),
    startingBalance: amount.refine((n) => n >= 0, 'Must not be negative.').nullable(),
    entries: z.array(entrySchema).max(PASS_LIMITS.entries),
    code: z
      .string()
      .min(1)
      .max(PASS_LIMITS.code)
      .refine((s) => !CONTROL.test(s), 'Use no control characters.')
      .nullable(),
    codeFormat: z.enum(['qr', 'code128', 'none']),
    codeKind: z.enum(PASS_CODE_KINDS).nullable().optional(),
    sealedPin: z
      .string()
      .refine(isSealedPin, 'Send the PIN sealed by the phone, never as it is.')
      .nullable()
      .optional(),
    expiresOn: realDate.nullable(),
    notes: optionalText(PASS_LIMITS.notes),
    archived: z.boolean(),
  })
  .strict()
  .superRefine((b, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if ((b.startingBalance === null) !== (b.currency === null))
      issue('currency', 'Send currency and startingBalance together, or neither.');
    if (b.startingBalance === null && b.entries.length > 0)
      issue('entries', 'Entries need a starting balance.');
    const ids = new Set(b.entries.map((e) => e.id));
    if (ids.size !== b.entries.length) issue('entries', 'Each entry needs its own id.');
    if (b.codeFormat !== 'none' && b.code === null)
      issue('code', 'A barcode or QR code needs the code it holds.');
    if (b.codeKind && b.codeFormat === 'none')
      issue('codeKind', 'Say how an older app draws it: codeFormat qr or code128.');
    if (b.sealedPin && b.kind !== 'gift_card') issue('sealedPin', 'Only a gift card has a PIN.');
    if (b.codeFormat === 'code128' && b.code !== null && !CODE128.test(b.code))
      issue('code', 'A Code 128 barcode holds only plain letters, digits and symbols.');
  });

export function registerPassRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;

  app.get('/v1/passes', async (c) => {
    const passes = await selectAll(c.env.DB, passesTable, '', [], 'created_at DESC, id');
    return c.json({ passes, keepsPins: true });
  });

  app.put('/v1/passes/:id', async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id))
      throw badRequest('Use a pass id of letters, digits, _ and - only.', 'invalid_body');
    const b = await parse(c, passBodySchema);
    const left = passBalance(b);
    if (left !== null && left < 0)
      throw conflict(
        'That would take the balance below 0. Check the amounts you spent.',
        'pass_balance_negative',
      );
    const before = await selectOne(c.env.DB, passesTable, 'id = ?', [id]);
    const now = nowIso(c.get('deps').now?.());
    const pass: Pass = {
      id,
      ...b,
      codeKind: b.codeKind ?? null,
      // An app that doesn't know the field leaves it out, and must not lose the PIN by that.
      sealedPin:
        b.kind !== 'gift_card'
          ? null
          : b.sealedPin === undefined
            ? (before?.sealedPin ?? null)
            : b.sealedPin,
      createdAt: before?.createdAt ?? now,
      updatedAt: now,
    };
    await insertStatement(c.env.DB, passesTable, pass, 'upsert').run();
    return c.json({ pass, created: !before }, before ? 200 : 201);
  });

  app.delete('/v1/passes/:id', async (c) => {
    const id = c.req.param('id');
    const before = await selectOne(c.env.DB, passesTable, 'id = ?', [id]);
    if (before) await c.env.DB.prepare('DELETE FROM passes WHERE id = ?').bind(id).run();
    return c.json({ deleted: !!before });
  });
}
