import { oauthOperation } from '../mcp/clients';
import { removeImportFile } from '../imports/cleanup';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { ClientInfo, GrantSummary } from '@cloudflare/workers-oauth-provider';
import { COLOR_SLOTS, parseDateWithFormat } from '@manaclaude/shared';
import type { CategoryBudget, ColorSlot, Goal, RecurringItem, Tag } from '@manaclaude/shared';
import type { Env } from '../env';
import type { AppDeps } from './app';
import { insertStatement, selectAll, selectOne } from '../db/table';
import { budgetsTable, goalsTable, receiptsTable, recurringTable, tagsTable } from '../db/tables';
import { nameWrites } from '../nightly/store';
import { editBill, tieToBill, untieFromBill } from '../services/bills';
import { mergeCategory, removeTag } from '../services/merge';
import { receiptCandidates } from '../receipts/service';
import { recurringNameKey } from '../nightly/transactions';
import { bulkInsertSpecs, runSpecs } from '../db/bulk';
import { ApiError, badRequest, conflict, notFound } from '../util/errors';
import { nowIso } from '../util/ids';

/**
 * Small edits the app makes that had no endpoint yet (session E2, so every
 * change in the app's features/*\/actions.ts reaches the backend): budgets
 * (session C's budget screen), subscription decisions and status (recurring),
 * receipt line items and removal (session A's receipt sheet), goals
 * (Planning), bills and subscriptions added or deleted by hand, new tags,
 * deleting a saved file layout or a stored statement file, bringing back
 * a dismissed alert, merging categories, and deleting or merging tags.
 */

type AppEnv = { Bindings: Env; Variables: { deps: AppDeps } };
type C = Context<AppEnv>;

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

const month = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM.');
const money = z
  .number()
  .int()
  .refine((n) => Number.isSafeInteger(n));
const budgetId = (m: string, categoryId: string) => `bud_${m}_${categoryId}`;
/** Ids the app makes for things it creates: letters, digits, _ and -. */
const appId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'Use letters, digits, _ and - only.');
const currencyCode = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code.');

export function registerEditRoutes<E extends AppEnv>(hono: Hono<E>): void {
  const app = hono as unknown as Hono<AppEnv>;

  // ---- Budgets ----------------------------------------------------------------
  app.put('/v1/budgets', async (c) => {
    const b = await parse(
      c,
      z.object({
        categoryId: z.string().min(1).max(100),
        month,
        amount: money,
        currency: z.string().regex(/^[A-Z]{3}$/),
        rollover: z.boolean(),
        flexType: z.enum(['fixed', 'flexible', 'non_monthly']).nullable(),
        applyToLaterMonths: z.boolean().optional(),
      }),
    );
    const fields = {
      amount: b.amount,
      currency: b.currency,
      rollover: b.rollover,
      flexType: b.flexType,
    };
    const rows: CategoryBudget[] = [
      { id: budgetId(b.month, b.categoryId), categoryId: b.categoryId, month: b.month, ...fields },
    ];
    if (b.applyToLaterMonths) {
      const later = await selectAll(c.env.DB, budgetsTable, 'category_id = ? AND month > ?', [
        b.categoryId,
        b.month,
      ]);
      for (const l of later) rows.push({ ...l, ...fields });
    }
    // Upsert on (category, month): the unique index decides, whatever the row id.
    await runSpecs(c.env.DB, [
      ...bulkInsertSpecs(budgetsTable, rows, 'ignore'),
      {
        sql: `UPDATE budgets SET amount = json_extract(j.value, '$[2]'), currency = json_extract(j.value, '$[3]'),
                rollover = json_extract(j.value, '$[4]'), flex_type = json_extract(j.value, '$[5]')
              FROM json_each(?) AS j
              WHERE budgets.category_id = json_extract(j.value, '$[0]') AND budgets.month = json_extract(j.value, '$[1]')`,
        params: [
          JSON.stringify(
            rows.map((r) => [
              r.categoryId,
              r.month,
              r.amount,
              r.currency,
              r.rollover ? 1 : 0,
              r.flexType,
            ]),
          ),
        ],
        rows: rows.length,
      },
    ]);
    return c.json({
      budgets: await selectAll(c.env.DB, budgetsTable, 'category_id = ? AND month >= ?', [
        b.categoryId,
        b.month,
      ]),
    });
  });

  app.delete('/v1/budgets/:month/:categoryId', async (c) => {
    const m = c.req.param('month');
    if (!/^\d{4}-\d{2}$/.test(m)) throw badRequest('Use YYYY-MM.');
    await c.env.DB.prepare('DELETE FROM budgets WHERE month = ? AND category_id = ?')
      .bind(m, c.req.param('categoryId'))
      .run();
    return c.json({ ok: true });
  });

  app.post('/v1/budgets/copy-previous', async (c) => {
    const b = await parse(c, z.object({ month }));
    const [y, mo] = b.month.split('-').map(Number) as [number, number];
    const prev = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7);
    const res = await c.env.DB.prepare(
      `INSERT OR IGNORE INTO budgets (id, category_id, month, amount, currency, rollover, flex_type)
       SELECT 'bud_' || ?1 || '_' || category_id, category_id, ?1, amount, currency, rollover, flex_type
       FROM budgets WHERE month = ?2`,
    )
      .bind(b.month, prev)
      .run();
    return c.json({ copied: res.meta.changes ?? 0 });
  });

  // ---- Recurring ----------------------------------------------------------------
  // A bill, subscription or income added by hand, under the id the app chose:
  // the same request again (after a lost answer) answers with the saved item and
  // makes nothing twice. The nightly job and "Find bills and subscriptions" then
  // match it to its transactions by account, name and sign, keeping its name,
  // kind and decision, instead of making a second one.
  const recurringBody = z
    .object({
      id: appId,
      name: z.string().trim().min(1).max(80),
      kind: z.enum(['bill', 'subscription', 'income']),
      frequency: z.enum(['weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'annual']),
      expectedAmount: money.refine((n) => n !== 0, 'Must not be 0.'),
      currency: currencyCode,
      accountId: z.string().min(1).max(100).nullable(),
      categoryId: z.string().min(1).max(100).nullable(),
      nextDueDate: z.string().nullable(),
      isVariable: z.boolean(),
    })
    .strict();

  app.post('/v1/recurring', async (c) => {
    const db = c.env.DB;
    const b = await parse(c, recurringBody);
    if ((b.kind === 'income') !== b.expectedAmount > 0)
      throw badRequest(
        'expectedAmount: bills and subscriptions are money out (below 0); income is money in (above 0).',
        'invalid_body',
      );
    if (b.nextDueDate !== null && !parseDateWithFormat(b.nextDueDate, 'YYYY-MM-DD'))
      throw badRequest('nextDueDate: use a real date as YYYY-MM-DD.', 'invalid_body');
    if (
      b.accountId &&
      !(await db.prepare('SELECT 1 FROM accounts WHERE id = ?').bind(b.accountId).first())
    )
      throw badRequest('accountId: this account does not exist.', 'invalid_body');
    if (
      b.categoryId &&
      !(await db.prepare('SELECT 1 FROM categories WHERE id = ?').bind(b.categoryId).first())
    )
      throw badRequest('categoryId: this category does not exist.', 'invalid_body');
    const before = await selectOne(db, recurringTable, 'id = ?', [b.id]);
    if (before) return c.json({ recurring: before, created: false });
    const item: RecurringItem = {
      ...b,
      merchantId: null,
      lastDate: null,
      status: 'active',
      decision: null,
      priceHistory: [],
      detectedBy: 'user',
      aiConfidence: null,
    };
    await db.batch([
      insertStatement(db, recurringTable, item),
      ...(item.accountId
        ? nameWrites(db, 'recurring', [
            { id: item.id, key: recurringNameKey(item.accountId, item.name, item.expectedAmount) },
          ])
        : []),
    ]);
    return c.json({ recurring: item, created: true }, 201);
  });

  // Deleting one also clears it from its transactions. Something the Worker
  // found in the transactions can be found again by the next run.
  app.delete('/v1/recurring/:id', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const before = await selectOne(db, recurringTable, 'id = ?', [id]);
    if (before)
      await db.batch([
        db.prepare('UPDATE transactions SET recurring_id = NULL WHERE recurring_id = ?').bind(id),
        db.prepare("DELETE FROM nightly_names WHERE kind = 'recurring' AND id = ?").bind(id),
        db.prepare('DELETE FROM recurring_items WHERE id = ?').bind(id),
      ]);
    return c.json({ deleted: !!before });
  });

  const recurringPatch = recurringBody
    .omit({ id: true, currency: true })
    .extend({
      decision: z.enum(['keep', 'cancel', 'review']).nullable(),
      status: z.enum(['active', 'paused', 'cancelled']),
      matches: z
        .array(z.object({ name: z.string().min(1).max(200), about: money.optional() }).strict())
        .max(50),
    })
    .partial()
    .strict();
  app.patch('/v1/recurring/:id', async (c) => {
    const patch = await parse(c, recurringPatch);
    const today = nowIso(c.get('deps').now?.()).slice(0, 10);
    return c.json(await editBill(c.env.DB, c.req.param('id'), patch, today));
  });

  // A charge you tie to a bill, or take off it, stays that way: the nightly run
  // never changes it.
  app.post('/v1/recurring/:id/charges', async (c) => {
    const b = await parse(
      c,
      z
        .object({
          transactionId: z.string().min(1).max(100),
          alike: z.enum(['none', 'all', 'about']),
        })
        .strict(),
    );
    const now = nowIso(c.get('deps').now?.());
    return c.json(await tieToBill(c.env.DB, c.req.param('id'), b.transactionId, b.alike, now));
  });
  app.delete('/v1/recurring/:id/charges/:transactionId', async (c) =>
    c.json(
      await untieFromBill(
        c.env.DB,
        c.req.param('id'),
        c.req.param('transactionId'),
        nowIso(c.get('deps').now?.()),
      ),
    ),
  );

  // ---- Goals ----------------------------------------------------------------------
  // PUT makes or replaces one goal under the id the app chose, so sending the
  // same request again after a lost answer changes nothing twice. The last
  // save wins. DELETE answers the same whether or not the goal was there.
  const goalBody = z
    .object({
      name: z.string().trim().min(1).max(80),
      kind: z.enum(['savings', 'debt_payoff', 'retirement', 'purchase']),
      targetAmount: money.refine((n) => n > 0, 'Must be more than 0.'),
      currency: currencyCode,
      targetDate: z.string().nullable(),
      accountIds: z.array(z.string().min(1).max(100)).max(50),
      manualProgress: money.refine((n) => n >= 0, 'Must not be negative.').nullable(),
      color: z.enum(COLOR_SLOTS as [ColorSlot, ...ColorSlot[]]),
    })
    .strict();

  app.put('/v1/goals/:id', async (c) => {
    const id = c.req.param('id');
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id))
      throw badRequest('Use a goal id of letters, digits, _ and - only.', 'invalid_body');
    const b = await parse(c, goalBody);
    if (b.targetDate !== null && !parseDateWithFormat(b.targetDate, 'YYYY-MM-DD'))
      throw badRequest('targetDate: use a real date as YYYY-MM-DD.', 'invalid_body');
    const accountIds = [...new Set(b.accountIds)];
    if (accountIds.length > 0) {
      const found = await c.env.DB.prepare(
        'SELECT count(*) AS n FROM accounts WHERE id IN (SELECT value FROM json_each(?))',
      )
        .bind(JSON.stringify(accountIds))
        .first<{ n: number }>();
      if ((found?.n ?? 0) !== accountIds.length)
        throw badRequest('accountIds: one of these accounts does not exist.', 'invalid_body');
    }
    const goal: Goal = { id, ...b, accountIds };
    const before = await selectOne(c.env.DB, goalsTable, 'id = ?', [id]);
    await insertStatement(c.env.DB, goalsTable, goal, 'upsert').run();
    return c.json({ goal, created: !before }, before ? 200 : 201);
  });

  app.delete('/v1/goals/:id', async (c) => {
    const id = c.req.param('id');
    const before = await selectOne(c.env.DB, goalsTable, 'id = ?', [id]);
    if (before) await c.env.DB.prepare('DELETE FROM goals WHERE id = ?').bind(id).run();
    return c.json({ deleted: !!before });
  });

  // ---- Tags -------------------------------------------------------------------------
  // PUT makes or renames a tag under the id the app chose. Names are unique
  // whatever their case, because imports find tags by name.
  app.put('/v1/tags/:id', async (c) => {
    const db = c.env.DB;
    const id = appId.safeParse(c.req.param('id'));
    if (!id.success)
      throw badRequest('Use a tag id of letters, digits, _ and - only.', 'invalid_body');
    const b = await parse(
      c,
      z
        .object({
          name: z.string().trim().min(1).max(40),
          color: z.enum(COLOR_SLOTS as [ColorSlot, ...ColorSlot[]]),
        })
        .strict(),
    );
    const clash = await db
      .prepare('SELECT id FROM tags WHERE lower(name) = lower(?) AND id <> ?')
      .bind(b.name, id.data)
      .first<{ id: string }>();
    if (clash) throw conflict('A tag with this name already exists.', 'tag_exists');
    const tag: Tag = { id: id.data, ...b };
    const before = await selectOne(db, tagsTable, 'id = ?', [tag.id]);
    await insertStatement(db, tagsTable, tag, 'upsert').run();
    return c.json({ tag, created: !before }, before ? 200 : 201);
  });

  // ---- Saved file layouts and stored statement files ------------------------------
  app.delete('/v1/import-mappings/:signature', async (c) => {
    const signature = c.req.param('signature');
    const before = await c.env.DB.prepare('SELECT 1 FROM import_mappings WHERE signature = ?')
      .bind(signature)
      .first();
    if (before)
      await c.env.DB.prepare('DELETE FROM import_mappings WHERE signature = ?')
        .bind(signature)
        .run();
    return c.json({ deleted: !!before });
  });

  // A stored file goes with its import record, and only while no saved
  // transaction comes from it: a saved import is undone first. The record and
  // the original go together, so a backup never finds one without the other.
  app.delete('/v1/vault/:id', async (c) => {
    await removeImportFile(c.env, c.req.param('id'), 'delete');
    return c.json({ deleted: true });
  });

  // ---- Alerts -----------------------------------------------------------------------
  app.post('/v1/alerts/:id/restore', async (c) => {
    const id = c.req.param('id');
    const before = await c.env.DB.prepare('SELECT 1 FROM alerts WHERE id = ?').bind(id).first();
    if (!before) throw notFound('Alert not found.');
    await c.env.DB.prepare('UPDATE alerts SET dismissed_at = NULL WHERE id = ?').bind(id).run();
    return c.json({ ok: true });
  });

  // ---- Merging categories, deleting and merging tags --------------------------------
  app.post('/v1/categories/:id/merge', async (c) => {
    const b = await parse(c, z.object({ into: z.string().min(1).max(100) }).strict());
    return c.json(await mergeCategory(c.env.DB, c.req.param('id'), b.into));
  });

  app.delete('/v1/tags/:id', async (c) => {
    const r = await removeTag(c.env.DB, c.req.param('id'), null);
    return c.json({ deleted: r.found, transactions: r.transactions, rules: r.rules });
  });

  app.post('/v1/tags/:id/merge', async (c) => {
    const b = await parse(c, z.object({ into: z.string().min(1).max(100) }).strict());
    const r = await removeTag(c.env.DB, c.req.param('id'), b.into);
    if (!r.found) throw notFound('Tag not found.');
    return c.json({ merged: true, transactions: r.transactions, rules: r.rules });
  });

  // ---- A receipt's likely transactions --------------------------------------------
  app.get('/v1/receipts/:id/candidates', async (c) => {
    const receipt = await selectOne(c.env.DB, receiptsTable, 'id = ?', [c.req.param('id')]);
    if (!receipt) throw notFound('Receipt not found.');
    return c.json({ candidates: await receiptCandidates(c.env.DB, receipt) });
  });

  // ---- Connected AI assistants (MCP OAuth clients) --------------------------------
  // Each registered client, whether it holds a grant now, and when it got it.
  // Removing one deletes it and revokes its grants; an access token it already
  // holds stays valid until it expires (one hour).
  app.get('/v1/mcp/clients', async (c) => {
    const oauth = c.env.OAUTH_PROVIDER;
    if (!oauth) throw new ApiError(503, 'not_configured', 'OAuth is not available.');
    const clients: ClientInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = await oauthOperation(() => oauth.listClients({ limit: 100, cursor }));
      clients.push(...r.items);
      cursor = r.cursor;
      if (!cursor) break;
    }
    if (cursor)
      throw new ApiError(503, 'oauth_list_incomplete', 'Unable to load all connected assistants.');
    const grants: GrantSummary[] = [];
    cursor = undefined;
    for (let page = 0; page < 10; page++) {
      const r = await oauthOperation(() => oauth.listUserGrants('owner', { limit: 100, cursor }));
      grants.push(...r.items);
      cursor = r.cursor;
      if (!cursor) break;
    }
    if (cursor)
      throw new ApiError(503, 'oauth_list_incomplete', 'Unable to load all authorizations.');
    const iso = (s: number | undefined) => (s ? new Date(s * 1000).toISOString() : null);
    const host = (u: string) => {
      try {
        return new URL(u).host;
      } catch {
        return u;
      }
    };
    return c.json({
      clients: clients
        .map((cl) => {
          const mine = grants.filter((g) => g.clientId === cl.clientId);
          return {
            clientId: cl.clientId,
            name: cl.clientName ?? null,
            redirectHosts: [...new Set(cl.redirectUris.map(host))],
            registeredAt: iso(cl.registrationDate),
            connected: mine.length > 0,
            connectedAt: iso(Math.max(0, ...mine.map((g) => g.createdAt)) || undefined),
            scopes: [...new Set(mine.flatMap((g) => g.scope))].sort(),
          };
        })
        .sort((a, b) => (b.registeredAt ?? '').localeCompare(a.registeredAt ?? '')),
    });
  });

  app.delete('/v1/mcp/clients/:id', async (c) => {
    const oauth = c.env.OAUTH_PROVIDER;
    if (!oauth) throw new ApiError(503, 'not_configured', 'OAuth is not available.');
    const id = c.req.param('id');
    if (!(await oauthOperation(() => oauth.lookupClient(id)))) return c.json({ deleted: false });
    await oauthOperation(() => oauth.deleteClient(id));
    return c.json({ deleted: true });
  });

  // ---- Receipts -------------------------------------------------------------------
  app.patch('/v1/receipts/:id', async (c) => {
    const b = await parse(
      c,
      z.object({
        lineItems: z
          .array(
            z.object({
              id: z.string().min(1).max(100),
              description: z.string().max(200),
              quantity: z.string().max(30).nullable(),
              amount: money,
              categoryId: z.string().max(100).nullable(),
            }),
          )
          .max(200),
      }),
    );
    const r = await selectOne(c.env.DB, receiptsTable, 'id = ?', [c.req.param('id')]);
    if (!r) throw notFound('Receipt not found.');
    const now = nowIso();
    await c.env.DB.prepare('UPDATE receipts SET line_items = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(b.lineItems), now, r.id)
      .run();
    return c.json({ receipt: { ...r, lineItems: b.lineItems, updatedAt: now } });
  });

  app.delete('/v1/receipts/:id', async (c) => {
    const r = await selectOne(c.env.DB, receiptsTable, 'id = ?', [c.req.param('id')]);
    if (!r) throw notFound('Receipt not found.');
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare(
        'UPDATE transactions SET receipt_id = NULL, updated_at = ? WHERE receipt_id = ?',
      ).bind(now, r.id),
      c.env.DB.prepare('DELETE FROM receipts WHERE id = ?').bind(r.id),
    ]);
    await c.env.FILES.delete(r.r2Key).catch(() => undefined);
    return c.json({ ok: true });
  });
}
