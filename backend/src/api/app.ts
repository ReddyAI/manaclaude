import { zerodhaTradebook } from '../imports/zerodha';
import {
  categoryCreate,
  categoryEdit,
  groupCreate,
  groupEdit,
  orderSchema,
  reorder,
  saveGroup,
  saveCategory,
  removeCategoryOrGroup,
} from '../services/categories';
import { registerAssistant, registrationSchema } from '../mcp/clients';
import { removeImportFile } from '../imports/cleanup';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  AI_PROVIDERS,
  BY_HEADER,
  DEFAULT_FX_QUOTES,
  DISPLAY_CURRENCY_MODES,
  IMPORT_FORMATS,
  LOOKS,
  PALETTES,
  RECORD_HEADER,
  SAID_HEADER,
  saidToKeep,
  safePath,
  type CsvMapping,
  type ImportFormat,
  type FxLatestResponse,
  type ImportResponse,
  type TransferLinkStatus,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import {
  ConnectorConfigError,
  ConnectorRateLimitedError,
  ConnectorRepairNeededError,
  LinkInputError,
  ProviderDataError,
  ProviderHttpError,
} from '@manaclaude/connectors';
import { localSampleSeedEnabled, type Env } from '../env';
import { sampleReviewSchema, seedBankReview } from '../history/sample-review';
import { AiDisabledError, AiUnavailableError, type AiDeps } from '../ai/provider';
import { assistantStepSchema, nextAssistantStep } from '../ai/assistant';
import { answerQuestion, askSchema } from '../ai/jobs/ask';
import { JOBS, runJob, type JobName } from '../ai/jobs';
import { listRecaps } from '../ai/jobs/recap';
import { newestPage } from '../db/pages';
import { fromRow, selectAll, selectOne } from '../db/table';
import {
  categoriesTable,
  categoryGroupsTable,
  connectionsTable,
  receiptsTable,
  recurringTable,
  rulesTable,
} from '../db/tables';
import { fxBackfillProgress } from '../fx/progress';
import { backfillFrankfurter, refreshRates, latestRate, loadRates } from '../fx/service';
import {
  commitImport,
  getImport,
  listImports,
  previewImport,
  previewImportMetadata,
  undoImport,
} from '../imports/service';
import { metadataMergeSchema, metadataTargetSchema } from '../imports/metadata';
import {
  attachReceipt,
  retryReceiptScan,
  searchReceipts,
  splitByReceipt,
  uploadReceipt,
} from '../receipts/service';
import { workerStatus } from '../services/status';
import { saveCashEntry, saveCashAccount } from '../services/cash';
import { cashRequestKey } from '../services/cash-requests';
import { createManualAccount, listAccounts, manualAccountSchema } from '../services/accounts';
import { accountDetail, accountPatchSchema, patchAccount } from '../services/account-editing';
import { accountDeleteSchema, deletionPreview, deleteAccount } from '../services/account-deletion';
import { deleteCashTransaction } from '../services/cash-deletion';
import { loadDataset } from '../services/dataset';
import { editTransaction } from '../services/edits';
import { confirmLink, linkManually, listLinks, rejectLink } from '../services/links';
import {
  cancelExpected,
  expectMoneyBack,
  releaseCredit,
  runMatchers,
  answerCredit,
} from '../services/money-back';
import { EXTENSION, isOrderKey } from '../services/order-key';
import { DEVICE_TOKEN_PREFIX, deviceOf, isTwoStepOn } from '../services/two-step';
import { previewRule, runRules, saveRule } from '../services/rules';
import { ensureDefaultCategories, loadDatasetIntoDb } from '../services/seed';
import { getSettings, updateSettings } from '../services/settings';
import { splitTransaction, undoSplit } from '../services/splits';
import { getTransaction, listTransactions } from '../services/transactions';
import { syncConnection } from '../sync/run';
import { accountMappingSchema, reviewAccountMapping } from '../link/account-mapping';
import {
  getHistoryPolicy,
  previewHistoryPolicy,
  saveHistoryPolicy,
  policyPreviewSchema,
  policySaveSchema,
} from '../history/service';
import { bankReviewList, resolveBankReview, bankReviewSchema } from '../history/reviews';
import {
  backfillBankMonth,
  backfillCommitSchema,
  backfillPreviewSchema,
} from '../history/backfill';
import { actingAs, actorOf } from '../changes/record';
import { registerChangeRoutes } from './changes';
import { registerProblemRoutes } from './problems';
import { noteProblem } from '../problems/own';
import { registerEditRoutes } from './edits';
import { registerOrderRoutes } from './orders';
import { registerPassRoutes } from './passes';
import { CONNECT_PATH, registerTwoStepRoutes } from './two-step';
import { registerAiRoutes } from './ai';
import { aiChoices, personalSettings } from './personal-settings';
import { isPublicLinkCallback, registerLinkRoutes } from './link';
import { ApiError, badRequest, notFound } from '../util/errors';
import { nowIso, safeEqual } from '../util/ids';

export interface AppDeps extends AiDeps {
  /** Outbound fetch for FX providers (tests pass a fake). */
  fetch?: typeof fetch;
  /** Clock for syncs, account creation, link sessions and import commits; defaults to real time. */
  now?: () => Date;
}

type AppEnv = {
  Bindings: Env;
  Variables: {
    deps: AppDeps;
    /** Which device asks, once two-step sign-in is on (services/two-step.ts). */
    device?: string;
  };
};

const money = z
  .number()
  .int()
  .refine((n) => Number.isSafeInteger(n), 'Must be whole minor units.');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code.');

const patchSchema = z
  .object({
    name: z.string().min(1).max(200),
    date: isoDate,
    amount: money,
    categoryId: z.string().nullable(),
    merchantId: z.string().nullable(),
    kind: z.enum([
      'regular',
      'transfer',
      'card_payment',
      'loan_payment',
      'investment_contribution',
    ]),
    notes: z.string().max(2000).nullable(),
    tagIds: z.array(z.string()),
    excluded: z.boolean(),
    reviewed: z.boolean(),
  })
  .partial()
  .strict();

const splitSchema = z.object({
  idempotencyKey: z.string().min(1).max(200),
  lines: z
    .array(
      z.object({
        amount: money,
        categoryId: z.string().nullable(),
        name: z.string().max(200).optional(),
        notes: z.string().max(2000).optional(),
        tagIds: z.array(z.string()).optional(),
        kind: z
          .enum(['regular', 'transfer', 'card_payment', 'loan_payment', 'investment_contribution'])
          .optional(),
      }),
    )
    .min(2)
    .max(50),
});

const cashSchema = z.object({
  idempotencyKey: cashRequestKey.optional(),
  amount: money,
  currency,
  categoryId: z.string().nullable().optional(),
  name: z.string().max(200).optional(),
  date: isoDate.optional(),
  notes: z.string().max(2000).nullable().optional(),
  accountId: z.string().min(1).optional(),
});

const conditionSchema = z.union([
  z.object({
    field: z.enum(['name', 'rawName']),
    op: z.enum(['contains', 'equals', 'starts_with', 'regex']),
    value: z.string().min(1).max(200),
    caseSensitive: z.boolean().optional(),
  }),
  z.object({ field: z.literal('amount'), op: z.enum(['equals', 'gt', 'lt']), value: money }),
  z.object({
    field: z.literal('amount'),
    op: z.literal('between'),
    value: z.tuple([money, money]),
  }),
  z.object({
    field: z.enum(['accountId', 'categoryId', 'currency']),
    op: z.enum(['equals', 'in']),
    value: z.union([z.string(), z.array(z.string())]),
  }),
]);
const actionSchema = z.union([
  z.object({ type: z.literal('set_category'), categoryId: z.string() }),
  z.object({ type: z.literal('set_name'), name: z.string().min(1).max(200) }),
  z.object({
    type: z.literal('set_kind'),
    kind: z.enum([
      'regular',
      'transfer',
      'card_payment',
      'loan_payment',
      'investment_contribution',
    ]),
  }),
  z.object({ type: z.literal('add_tag'), tagId: z.string() }),
  z.object({ type: z.literal('mark_reviewed') }),
  z.object({ type: z.literal('exclude') }),
]);
const ruleSchema = z.object({
  name: z.string().min(1).max(200),
  enabled: z.boolean().default(true),
  priority: z.number().int().default(100),
  match: z.enum(['all', 'any']).default('all'),
  conditions: z.array(conditionSchema).min(1).max(20),
  actions: z.array(actionSchema).min(1).max(10),
});

const ruleSaveSchema = ruleSchema.extend({
  previewToken: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

const policyValues = z
  .object({
    transfers: z.enum(['exclude', 'count']),
    cardPayments: z.enum(['exclude', 'count']),
    investmentContributions: z.enum(['exclude', 'count']),
    loanPrincipal: z.enum(['exclude', 'count']),
    refunds: z.enum(['reduce_category', 'count_as_income']),
    categoryFloor: z.enum(['none', 'zero']),
    pendingTransactions: z.enum(['include', 'exclude']),
    cashBack: z.enum(['leave_out', 'reduce_category']),
  })
  .partial()
  .strict();

/** What an entry that came in is for. */
const creditAnswerSchema = z.union([
  z.object({ purchaseId: z.string(), kind: z.enum(['offer', 'refund']).optional() }).strict(),
  z.object({ as: z.enum(['cash_back', 'none']) }).strict(),
]);
const expectedSchema = z
  .object({
    amount: z.number().int().positive().refine(Number.isSafeInteger, 'Must be whole minor units.'),
    kind: z.enum(['offer', 'refund']).optional(),
  })
  .strict();

const settingsSchema = z
  .object({
    displayCurrencyMode: z.enum(DISPLAY_CURRENCY_MODES as [string, ...string[]]),
    primaryCurrency: currency,
    secondaryCurrency: currency,
    aiEnabled: z.boolean(),
    aiProvider: z.enum(AI_PROVIDERS),
    aiChoices,
    look: z.enum(LOOKS as [string, ...string[]]),
    palette: z.enum(PALETTES),
    colorScheme: z.enum(['system', 'light', 'dark']),
    hapticsEnabled: z.boolean(),
    dashboardLayout: z.enum(['widgets', 'safe_to_spend']),
    moneyPolicies: policyValues,
    mcpWriteToolsEnabled: z.boolean(),
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    flexBudgeting: z.boolean(),
    defaultRollover: z.boolean(),
    // Planning's assumptions, as the app keeps them (with its volatility).
    planning: z
      .object({
        currency,
        currentAge: z.number().int().min(0).max(120),
        retirementAge: z.number().int().min(0).max(120),
        annualReturn: z.number().min(0).max(1),
        inflation: z.number().min(0).max(1),
        monthlyContribution: z.number().int().min(0).refine(Number.isSafeInteger),
        annualExpenses: z.number().int().min(0).refine(Number.isSafeInteger),
        withdrawalRate: z.number().min(0).max(1),
        volatility: z.number().min(0).max(1).optional(),
      })
      .strict(),
    ...personalSettings,
  })
  .partial()
  .strict();

/**
 * A change the app's assistant makes for you says so, and what you told it. Of a gift card
 * or pass it doesn't: its number or PIN is easily told along with it.
 */
function noteAssistant(c: Context<AppEnv>): void {
  const actor = actorOf(c.env.DB);
  if (!actor || c.req.header(BY_HEADER) !== 'assistant') return;
  actor.who = 'assistant';
  const said = c.req.header(SAID_HEADER);
  if (!said || c.req.path.startsWith('/v1/passes')) return;
  try {
    const kept = saidToKeep(decodeURIComponent(said));
    if (kept) actor.detail = { said: kept };
  } catch {
    // Not percent-encoded: the change matters more than the sentence.
  }
}

async function body<T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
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

async function fileFrom(c: Context<AppEnv>): Promise<{ form: FormData; file: File }> {
  const type = c.req.header('content-type') ?? '';
  if (!type.includes('multipart/form-data'))
    throw badRequest('Send the file as multipart/form-data in a "file" field.');
  const form = await c.req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') throw badRequest('Missing the "file" field.');
  return { form, file };
}

/**
 * The API under /v1. Bearer APP_API_TOKEN on every request; fails closed when
 * the secret is missing. With two-step sign-in on, that token only connects a
 * device, and each device sends its own (services/two-step.ts). The Chrome
 * extension has a key that can only send orders in (services/order-key.ts).
 */
export function createApp(deps: AppDeps = {}) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.set('deps', { ...deps, waitUntil: (work) => c.executionCtx.waitUntil(work) });
    await next();
  });
  app.use('/v1/*', async (c, next) => {
    const origin = c.env.APP_ORIGIN ?? '*';
    return cors({
      origin: origin === '*' ? '*' : origin.split(',').map((o) => o.trim()),
      allowHeaders: ['authorization', 'content-type', BY_HEADER, SAID_HEADER],
      exposeHeaders: ['Retry-After', RECORD_HEADER],
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    })(c, next);
  });
  app.use('/v1/*', async (c, next) => {
    noteAssistant(c);
    await next();
    c.header(RECORD_HEADER, '1');
  });
  app.use('/v1/*', async (c, next) => {
    if (c.req.method === 'OPTIONS') return next();
    // Provider redirects (Zerodha Kite...) arrive from the user's browser with no token; see api/link.ts.
    if (isPublicLinkCallback(new URL(c.req.url).pathname)) return next();
    const expected = c.env.APP_API_TOKEN;
    if (!expected)
      return c.json(
        { error: 'not_configured', message: 'Set the APP_API_TOKEN secret first.' },
        503,
      );
    const got = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { pathname } = new URL(c.req.url);
    const asks = (method: string, path: string) => c.req.method === method && pathname === path;
    if (got && safeEqual(got, expected)) {
      if (asks('POST', CONNECT_PATH) || !(await isTwoStepOn(c.env.DB))) return next();
      // 403, not 401: an app from before two-step sign-in shows this message as it is.
      return c.json(
        {
          error: 'code_needed',
          message:
            "Two-step sign-in is on, so this device needs a code from your authenticator app. If Passbook doesn't ask for one here, update it first.",
        },
        403,
      );
    }
    const now = c.get('deps').now?.() ?? new Date();
    if (got.startsWith(DEVICE_TOKEN_PREFIX)) {
      const device = await deviceOf(c.env.DB, got, { now, mayWrite: !c.env.MAINTENANCE_READ });
      if (device) {
        c.set('device', device);
        const actor = actorOf(c.env.DB);
        if (actor) actor.device = device;
        return next();
      }
      if (await isTwoStepOn(c.env.DB))
        return c.json({ error: 'signed_out', message: 'This device was signed out.' }, 401);
    }
    if (!asks('POST', '/v1/orders/import') || !(await isOrderKey(c.env.DB, got, now)))
      return c.json({ error: 'unauthorized', message: 'Missing or wrong API token.' }, 401);
    await actingAs(c.env.DB, { who: 'app', name: EXTENSION }, next);
  });

  app.onError(async (err, c) => {
    if (err instanceof ApiError)
      return c.json({ error: err.code, message: err.message }, err.status as 400);
    // Provider trouble while linking or syncing: short messages that never carry a provider body or a credential.
    if (err instanceof LinkInputError)
      return c.json({ error: 'link_input', message: err.message }, 400);
    if (err instanceof ConnectorConfigError)
      return c.json({ error: 'not_configured', message: err.message }, 503);
    if (err instanceof ConnectorRateLimitedError) {
      c.header('Retry-After', String(err.retryAfterSeconds ?? 15));
      return c.json({ error: 'rate_limited', message: err.message }, 429);
    }
    if (err instanceof ProviderHttpError) {
      const keys = err.status === 401 || err.status === 403;
      return c.json(
        {
          error: 'provider_error',
          message: keys
            ? `${err.provider} refused the request. Check the app's keys for ${err.provider} in GitHub secrets.`
            : `${err.provider} did not answer properly (HTTP ${err.status}). Try again in a minute.`,
        },
        502,
      );
    }
    if (err instanceof ProviderDataError)
      return c.json({ error: 'provider_error', message: err.message }, 502);
    if (err instanceof ConnectorRepairNeededError)
      return c.json({ error: 'needs_repair', message: err.message }, 409);
    if (err instanceof AiDisabledError)
      return c.json({ error: 'ai_disabled', message: err.message }, 409);
    if (err instanceof AiUnavailableError)
      return c.json({ error: 'ai_unavailable', message: err.message, trouble: err.trouble }, 503);
    const problem = await noteProblem(err, `${c.req.method} ${safePath(c.req.path)}`);
    const said = `Something went wrong on the server${problem ? `. It's problem ${problem} in Status` : ''}.`;
    return c.json({ error: 'internal', message: said, ...(problem && { problem }) }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));

  app.get('/health', async (c) => {
    const settings = c.env.DB ? await getSettings(c.env.DB).catch(() => null) : null;
    return c.json({
      ok: true,
      service: 'manaclaude-api',
      policies: settings?.moneyPolicies ?? null,
    });
  });

  app.get('/v1/status', async (c) => c.json(await workerStatus(c.env, c.get('deps').now?.())));

  // ---- Account-linking callbacks (public paths, built by session E2) ----
  registerLinkRoutes(app);
  registerEditRoutes(app);
  registerChangeRoutes(app);
  registerProblemRoutes(app);
  registerOrderRoutes(app);
  registerPassRoutes(app);
  registerTwoStepRoutes(app);
  registerAiRoutes(app);
  app.get('/v1/history-policy', async (c) => c.json(await getHistoryPolicy(c.env.DB)));
  app.post('/v1/history-policy/backfill/preview', async (c) =>
    c.json(await backfillBankMonth(c.env, await body(c, backfillPreviewSchema), c.get('deps'))),
  );
  app.post('/v1/history-policy/backfill/commit', async (c) =>
    c.json(await backfillBankMonth(c.env, await body(c, backfillCommitSchema), c.get('deps'))),
  );
  app.post('/v1/history-policy/preview', async (c) => {
    const input = await body(c, policyPreviewSchema);
    const { snapshot: _snapshot, ...review } = await previewHistoryPolicy(c.env.DB, input.policy);
    return c.json(review);
  });
  app.put('/v1/history-policy', async (c) =>
    c.json(
      await saveHistoryPolicy(
        c.env.DB,
        await body(c, policySaveSchema),
        nowIso(c.get('deps').now?.()),
      ),
    ),
  );
  app.get('/v1/history-policy/bank-reviews', async (c) => c.json(await bankReviewList(c.env.DB)));
  app.get('/v1/history-policy/bank-reviews/:id', async (c) =>
    c.json({ review: (await bankReviewList(c.env.DB, c.req.param('id'))).reviews[0]! }),
  );
  app.post('/v1/history-policy/bank-reviews/:id', async (c) =>
    c.json(
      await resolveBankReview(
        c.env.DB,
        c.req.param('id'),
        await body(c, bankReviewSchema),
        nowIso(c.get('deps').now?.()),
      ),
    ),
  );

  // ---- Dataset, accounts, transactions -----------------------------------
  app.get('/v1/dataset', async (c) => {
    if (!c.env.MAINTENANCE_READ) await ensureDefaultCategories(c.env.DB);
    return c.json(await loadDataset(c.env.DB));
  });
  app.get('/v1/accounts', async (c) => c.json({ accounts: await listAccounts(c.env.DB) }));
  app.get('/v1/accounts/:id', async (c) =>
    c.json(await accountDetail(c.env.DB, c.req.param('id'))),
  );
  app.patch('/v1/accounts/:id', async (c) => {
    const input = await body(c, accountPatchSchema);
    return c.json(await patchAccount(c.env.DB, c.req.param('id'), input, c.get('deps').now));
  });
  app.get('/v1/accounts/:id/deletion-preview', async (c) =>
    c.json((await deletionPreview(c.env.DB, c.req.param('id'))).preview),
  );
  app.delete('/v1/accounts/:id', async (c) => {
    const input = await body(c, accountDeleteSchema);
    return c.json(
      await deleteAccount(c.env.DB, c.req.param('id'), input.previewToken, c.get('deps').now),
    );
  });
  app.delete('/v1/transactions/:id', async (c) =>
    c.json(await deleteCashTransaction(c.env.DB, c.req.param('id'), c.get('deps').now)),
  );
  app.post('/v1/accounts/:id/zerodha-tradebook/preview', async (c) => {
    const { file } = await fileFrom(c);
    return c.json(
      await zerodhaTradebook(c.env.DB, c.req.param('id'), file, nowIso(c.get('deps').now?.())),
    );
  });
  app.post('/v1/accounts/:id/zerodha-tradebook/commit', async (c) => {
    const { file, form } = await fileFrom(c);
    const token = form.get('previewToken');
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))
      throw badRequest('Preview the tradebook before saving it.');
    return c.json(
      await zerodhaTradebook(
        c.env.DB,
        c.req.param('id'),
        file,
        nowIso(c.get('deps').now?.()),
        token,
      ),
    );
  });
  app.post('/v1/accounts/manual', async (c) => {
    const input = await body(c, manualAccountSchema);
    const result = await createManualAccount(c.env.DB, input, c.get('deps').now);
    return c.json(result, result.replayed ? 200 : 201);
  });
  app.post('/v1/accounts/cash', async (c) => {
    const b = await body(
      c,
      z.object({
        idempotencyKey: cashRequestKey.optional(),
        name: z.string().trim().min(1).max(100),
        currency,
        balance: money.optional(),
        isDefault: z.boolean().optional(),
      }),
    );
    const { value: account, replayed } = await saveCashAccount(c.env.DB, b, c.get('deps').now);
    return c.json(b.idempotencyKey ? { account, replayed } : { account }, replayed ? 200 : 201);
  });

  app.get('/v1/transactions', async (c) => {
    const q = c.req.query();
    const transactions = await listTransactions(c.env.DB, {
      from: q.from,
      to: q.to,
      accountId: q.accountId,
      categoryId: q.categoryId,
      search: q.q,
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
    return c.json({ transactions });
  });
  app.get('/v1/transactions/:id', async (c) => {
    const t = await getTransaction(c.env.DB, c.req.param('id'));
    if (!t) throw notFound('Transaction not found.');
    return c.json({ transaction: t });
  });
  app.patch('/v1/transactions/:id', async (c) => {
    const patch = await body(c, patchSchema);
    return c.json({
      transaction: await editTransaction(c.env.DB, c.req.param('id'), patch, {
        now: c.get('deps').now,
      }),
    });
  });
  app.post('/v1/transactions/:id/review', async (c) => {
    const b = await body(c, z.object({ reviewed: z.boolean() }));
    return c.json({
      transaction: await editTransaction(c.env.DB, c.req.param('id'), { reviewed: b.reviewed }),
    });
  });
  app.post('/v1/transactions/:id/category', async (c) => {
    const b = await body(c, z.object({ categoryId: z.string().nullable() }));
    return c.json({
      transaction: await editTransaction(c.env.DB, c.req.param('id'), { categoryId: b.categoryId }),
    });
  });
  app.post('/v1/transactions/:id/split', async (c) => {
    const b = await body(c, splitSchema);
    const res = await splitTransaction(c.env.DB, { parentTransactionId: c.req.param('id'), ...b });
    return c.json(res, res.replayed ? 200 : 201);
  });
  app.delete('/v1/transactions/:id/split', async (c) => {
    const parent = await undoSplit(c.env.DB, c.req.param('id'));
    return c.json({ parent, children: [], replayed: false });
  });
  app.post('/v1/transactions/:id/link', async (c) => {
    const b = await body(c, z.object({ otherTransactionId: z.string() }));
    return c.json(
      { link: await linkManually(c.env.DB, c.req.param('id'), b.otherTransactionId) },
      201,
    );
  });
  app.post('/v1/transactions/:id/unlink', async (c) => {
    const t = await getTransaction(c.env.DB, c.req.param('id'));
    if (!t) throw notFound('Transaction not found.');
    if (!t.transferLinkId) throw badRequest('This transaction is not linked.');
    return c.json({ link: await rejectLink(c.env.DB, t.transferLinkId) });
  });

  // ---- Money that came back for a purchase ---------------------------------
  // :id is the entry the money came in with, or, where it is still expected, the purchase.
  app.put('/v1/transactions/:id/money-back', async (c) => {
    const answer = await body(c, creditAnswerSchema);
    return c.json({ moneyBack: await answerCredit(c.env.DB, c.req.param('id'), answer) });
  });
  app.delete('/v1/transactions/:id/money-back', async (c) =>
    c.json({ moneyBack: await releaseCredit(c.env.DB, c.req.param('id')) }),
  );
  app.post('/v1/transactions/:id/money-back/expected', async (c) => {
    const { kind, amount } = await body(c, expectedSchema);
    const row = await expectMoneyBack(c.env.DB, c.req.param('id'), {
      amount,
      ...(kind ? { kind } : {}),
    });
    return c.json({ moneyBack: row }, 201);
  });
  app.delete('/v1/money-back/:id', async (c) => {
    await cancelExpected(c.env.DB, c.req.param('id'));
    return c.json({ ok: true });
  });

  app.get('/v1/transfer-links', async (c) => {
    const status = c.req.query('status') as TransferLinkStatus | undefined;
    return c.json({ links: await listLinks(c.env.DB, status) });
  });
  app.post('/v1/transfer-links/run', async (c) => c.json(await runMatchers(c.env.DB)));
  app.post('/v1/transfer-links/:id/confirm', async (c) =>
    c.json({ link: await confirmLink(c.env.DB, c.req.param('id')) }),
  );
  app.post('/v1/transfer-links/:id/reject', async (c) =>
    c.json({ link: await rejectLink(c.env.DB, c.req.param('id')) }),
  );

  app.post('/v1/cash', async (c) => {
    const b = await body(c, cashSchema);
    const { value: transaction, replayed } = await saveCashEntry(c.env.DB, b, c.get('deps').now);
    return c.json(
      b.idempotencyKey ? { transaction, replayed } : { transaction },
      replayed ? 200 : 201,
    );
  });

  // ---- Categories and rules ------------------------------------------------
  app.get('/v1/categories', async (c) => {
    if (!c.env.MAINTENANCE_READ) await ensureDefaultCategories(c.env.DB);
    return c.json({ categories: await selectAll(c.env.DB, categoriesTable, '', [], '"order"') });
  });
  app.get('/v1/category-groups', async (c) => {
    if (!c.env.MAINTENANCE_READ) await ensureDefaultCategories(c.env.DB);
    return c.json({ groups: await selectAll(c.env.DB, categoryGroupsTable, '', [], '"order",id') });
  });
  app.post('/v1/category-groups', async (c) => {
    const input = await body(c, groupCreate);
    await ensureDefaultCategories(c.env.DB);
    return c.json({ group: await saveGroup(c.env.DB, input) }, 201);
  });
  app.post('/v1/category-groups/reorder', async (c) =>
    c.json(await reorder(c.env.DB, 'category_groups', (await body(c, orderSchema)).ids)),
  );
  app.post('/v1/category-groups/:id/reorder', async (c) =>
    c.json(
      await reorder(c.env.DB, 'categories', (await body(c, orderSchema)).ids, c.req.param('id')),
    ),
  );
  app.patch('/v1/category-groups/:id', async (c) =>
    c.json({ group: await saveGroup(c.env.DB, await body(c, groupEdit), c.req.param('id')) }),
  );
  app.delete('/v1/category-groups/:id', async (c) =>
    c.json(await removeCategoryOrGroup(c.env.DB, 'category_groups', c.req.param('id'))),
  );
  app.post('/v1/categories', async (c) => {
    const input = await body(c, categoryCreate);
    await ensureDefaultCategories(c.env.DB);
    return c.json({ category: await saveCategory(c.env.DB, input) }, 201);
  });
  app.patch('/v1/categories/:id', async (c) =>
    c.json({
      category: await saveCategory(c.env.DB, await body(c, categoryEdit), c.req.param('id')),
    }),
  );
  app.delete('/v1/categories/:id', async (c) =>
    c.json(await removeCategoryOrGroup(c.env.DB, 'categories', c.req.param('id'))),
  );

  app.get('/v1/rules', async (c) =>
    c.json({ rules: await selectAll(c.env.DB, rulesTable, '', [], 'priority') }),
  );
  app.post('/v1/rules/preview', async (c) =>
    c.json(await previewRule(c.env.DB, await body(c, ruleSchema))),
  );
  app.post('/v1/rules/:id/preview', async (c) =>
    c.json(await previewRule(c.env.DB, await body(c, ruleSchema), c.req.param('id'))),
  );
  app.post('/v1/rules', async (c) => {
    const { previewToken, ...input } = await body(c, ruleSaveSchema);
    return c.json(
      await saveRule(c.env.DB, input, { apply: c.req.query('apply') !== 'false', previewToken }),
      201,
    );
  });
  app.put('/v1/rules/:id', async (c) => {
    const { previewToken, ...input } = await body(c, ruleSaveSchema);
    return c.json(
      await saveRule(c.env.DB, input, {
        id: c.req.param('id'),
        apply: c.req.query('apply') !== 'false',
        previewToken,
      }),
    );
  });
  app.delete('/v1/rules/:id', async (c) => {
    await c.env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(c.req.param('id')).run();
    return c.body(null, 204);
  });
  app.post('/v1/rules/run', async (c) => c.json({ changed: await runRules(c.env.DB) }));

  // ---- Imports and the statement vault --------------------------------------
  app.post('/v1/imports', async (c) => {
    const { form, file } = await fileFrom(c);
    const format = (form.get('format') as string | null) || undefined;
    if (format && !IMPORT_FORMATS.includes(format as ImportFormat))
      throw badRequest('Unknown format.');
    let mapping: CsvMapping | undefined;
    const rawMapping = form.get('mapping');
    if (typeof rawMapping === 'string' && rawMapping) {
      try {
        mapping = JSON.parse(rawMapping) as CsvMapping;
      } catch {
        throw badRequest('mapping must be JSON.');
      }
    }
    let accountMappings: Record<string, string> | undefined;
    const rawAccounts = form.get('accountMappings');
    if (rawAccounts !== null) {
      try {
        accountMappings = z
          .record(z.string(), z.string().min(1))
          .parse(JSON.parse(String(rawAccounts)));
      } catch {
        throw badRequest(
          'accountMappings must be a JSON object mapping file account names to account IDs.',
        );
      }
    }
    const dayFirst = form.get('preferDayFirst');
    if (dayFirst !== null && dayFirst !== 'true' && dayFirst !== 'false')
      throw badRequest('preferDayFirst must be true or false.');
    const preview = await previewImport(
      c.env,
      {
        bytes: new Uint8Array(await file.arrayBuffer()),
        fileName: file.name || 'upload',
        contentType: file.type,
        format: format as ImportFormat | undefined,
        accountId: (form.get('accountId') as string | null) || undefined,
        mapping,
        accountMappings,
        currency: (form.get('currency') as string | null) || undefined,
        fromDate: (form.get('fromDate') as string | null) || undefined,
        toDate: (form.get('toDate') as string | null) || undefined,
        skipRows: form.get('skipRows') ? Number(form.get('skipRows')) : undefined,
        preferDayFirst: form.get('preferDayFirst')
          ? form.get('preferDayFirst') === 'true'
          : undefined,
        timeZone: (form.get('timeZone') as string | null) || undefined,
      },
      c.get('deps'),
    );
    const wantCommit = form.get('commit') === 'true';
    if (wantCommit && preview.format === 'pdf')
      throw badRequest('PDF statements need a look at the preview first.');
    const result =
      wantCommit && preview.status === 'preview'
        ? await commitImport(c.env, preview.importId, {}, c.get('deps').now)
        : null;
    const res: ImportResponse = { preview, result };
    return c.json(res, 201);
  });
  app.get('/v1/imports', async (c) => c.json(await listImports(c.env.DB, c.req.query())));
  app.get('/v1/imports/:id', async (c) => c.json(await getImport(c.env.DB, c.req.param('id'))));
  app.post('/v1/imports/:id/duplicate-metadata/preview', async (c) => {
    const b = await body(c, metadataTargetSchema);
    return c.json(
      await previewImportMetadata(c.env.DB, c.req.param('id'), b.line, b.transactionId),
    );
  });
  app.post('/v1/imports/:id/commit', async (c) => {
    const b = await body(
      c,
      z.object({
        skipLines: z.array(z.number().int()).optional(),
        keepLines: z.array(z.number().int().positive()).optional(),
        createAccounts: z.boolean().optional(),
        mergeLines: z.array(metadataMergeSchema).max(100).optional(),
      }),
    );
    return c.json(await commitImport(c.env, c.req.param('id'), b, c.get('deps').now));
  });
  app.post('/v1/imports/:id/discard', async (c) => {
    await removeImportFile(c.env, c.req.param('id'), 'discard', c.get('deps').now?.());
    return c.json({ ok: true });
  });
  app.delete('/v1/imports/:id/transactions', async (c) =>
    c.json(await undoImport(c.env.DB, c.req.param('id'))),
  );
  app.get('/v1/import-mappings', async (c) => {
    const res = await c.env.DB.prepare(
      'SELECT signature, name, account_id, mapping, updated_at FROM import_mappings ORDER BY updated_at DESC',
    ).all<Record<string, string>>();
    return c.json({
      mappings: res.results.map((r) => ({
        signature: r.signature,
        name: r.name,
        accountId: r.account_id ?? null,
        mapping: JSON.parse(r.mapping!) as CsvMapping,
        updatedAt: r.updated_at,
      })),
    });
  });
  app.get('/v1/vault', async (c) => {
    const { imports: files, nextCursor } = await listImports(c.env.DB, c.req.query());
    return c.json({ files, nextCursor });
  });
  app.get('/v1/vault/:id/file', async (c) => {
    const rec = await getImport(c.env.DB, c.req.param('id'));
    const obj = await c.env.FILES.get(rec.r2Key);
    if (!obj) throw notFound('The original file is missing from the vault.');
    return new Response(obj.body, {
      headers: {
        'content-type': rec.contentType,
        'content-disposition': `attachment; filename="${rec.fileName.replace(/["\\]/g, '_')}"`,
        'cache-control': 'private, no-store',
      },
    });
  });

  // ---- Receipts ---------------------------------------------------------------
  app.post('/v1/receipts', async (c) => {
    const { form, file } = await fileFrom(c);
    const key = form.get('idempotencyKey');
    const target = form.get('transactionId');
    if (
      (key !== null && typeof key !== 'string') ||
      (target !== null && typeof target !== 'string')
    )
      throw badRequest('Use text for the receipt key and transaction ID.', 'invalid_body');
    const res = await uploadReceipt(
      c.env,
      {
        bytes: new Uint8Array(await file.arrayBuffer()),
        contentType: file.type,
        transactionId: target || undefined,
        idempotencyKey: key ?? undefined,
      },
      c.get('deps'),
      c.get('deps').now,
    );
    return c.json(res, res.replayed ? 200 : 201);
  });
  app.get('/v1/receipts', async (c) =>
    c.json({
      receipts: await searchReceipts(c.env.DB, {
        query: c.req.query('q'),
        from: c.req.query('from'),
        to: c.req.query('to'),
      }),
    }),
  );
  app.get('/v1/receipts/:id/image', async (c) => {
    const r = await selectOne(c.env.DB, receiptsTable, 'id = ?', [c.req.param('id')]);
    if (!r) throw notFound('Receipt not found.');
    const obj = await c.env.FILES.get(r.r2Key);
    if (!obj) throw notFound('Image missing.');
    return new Response(obj.body, {
      headers: {
        'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg',
        'cache-control': 'private, no-store',
      },
    });
  });
  app.post('/v1/receipts/:id/retry', async (c) => {
    const deps = c.get('deps');
    return c.json(await retryReceiptScan(c.env, c.req.param('id'), deps, deps.now));
  });
  app.post('/v1/receipts/:id/attach', async (c) => {
    const b = await body(c, z.object({ transactionId: z.string() }));
    return c.json({ receipt: await attachReceipt(c.env.DB, c.req.param('id'), b.transactionId) });
  });
  app.post('/v1/receipts/:id/split', async (c) => {
    const b = await body(c, z.object({ idempotencyKey: z.string().min(1) }));
    return c.json(await splitByReceipt(c.env.DB, c.req.param('id'), b.idempotencyKey), 201);
  });

  // ---- FX -------------------------------------------------------------------
  app.get('/v1/fx/latest', async (c) => {
    const base = (c.req.query('base') ?? 'USD').toUpperCase();
    const quote = (c.req.query('quote') ?? 'INR').toUpperCase();
    const r = await latestRate(c.env.DB, base, quote);
    const res: FxLatestResponse = {
      base,
      quote,
      rate: r?.rate ?? null,
      asOf: r?.asOf ?? null,
      source: r?.source ?? null,
    };
    return c.json(res);
  });
  app.get('/v1/fx/rates', async (c) => {
    const from = c.req.query('from');
    const to = c.req.query('to');
    const rates = (await loadRates(c.env.DB)).filter(
      (r) => (!from || r.date >= from) && (!to || r.date <= to),
    );
    return c.json({ rates });
  });
  app.get('/v1/fx/backfill/progress', async (c) => {
    const requested = c.req.query('quotes');
    if (requested !== undefined && !/^[A-Za-z]{3}(?:,[A-Za-z]{3}){0,31}$/.test(requested)) {
      throw badRequest(
        'Send up to 32 comma-separated three-letter currency codes.',
        'invalid_fx_quotes',
      );
    }
    const quotes = requested ? [...new Set(requested.toUpperCase().split(','))] : DEFAULT_FX_QUOTES;
    const progress = await fxBackfillProgress(c.env.DB, quotes, c.get('deps').now?.());
    return c.json(progress, 200, { 'cache-control': 'private, no-store' });
  });
  app.post('/v1/fx/refresh', async (c) => {
    const result = await refreshRates(c.env, c.get('deps').fetch, c.get('deps').now?.());
    if (Object.values(result.sources).every((source) => source.status !== 'ok'))
      return c.json(
        {
          ...result,
          error: 'fx_refresh_failed',
          message: 'No exchange-rate source could refresh rates. Saved rates are still available.',
        },
        503,
      );
    return c.json(result);
  });
  app.post('/v1/fx/backfill', async (c) => {
    const b = await body(c, z.object({ from: isoDate, to: isoDate }));
    return c.json({
      stored: await backfillFrankfurter(
        c.env,
        b.from,
        b.to,
        c.get('deps').fetch,
        c.get('deps').now?.(),
      ),
    });
  });

  // ---- Settings and AI --------------------------------------------------------
  app.get('/v1/settings', async (c) => c.json(await getSettings(c.env.DB)));
  app.patch('/v1/settings', async (c) => {
    const b = await body(c, settingsSchema);
    return c.json(await updateSettings(c.env.DB, b as never));
  });
  app.post('/v1/ai/jobs/:job', async (c) => {
    const job = c.req.param('job') as JobName;
    if (!JOBS.includes(job)) throw badRequest(`Unknown job. Use one of: ${JOBS.join(', ')}.`);
    return c.json(await runJob(c.env, job, c.get('deps')));
  });
  app.post('/v1/ai/ask', async (c) => {
    const b = await body(c, askSchema);
    const deps = c.get('deps');
    return c.json(await answerQuestion(c.env, b, deps, nowIso(deps.now?.()).slice(0, 10)));
  });
  app.post('/v1/assistant/step', async (c) =>
    c.json(await nextAssistantStep(c.env, await body(c, assistantStepSchema), c.get('deps'))),
  );
  app.get('/v1/alerts', async (c) => {
    // ?dismissed=1 lists the dismissed ones instead, newest dismissal first.
    const dismissed = c.req.query('dismissed') === '1';
    const { rows, nextCursor } = await newestPage(
      c.env.DB,
      dismissed ? 'dismissed' : 'alerts',
      c.req.query(),
    );
    return c.json({
      nextCursor,
      alerts: rows.map((r) => ({
        id: r.id,
        type: r.type,
        transactionId: r.transaction_id,
        recurringId: r.recurring_id,
        message: r.message,
        amount: r.amount,
        currency: r.currency,
        createdAt: r.created_at,
        dismissedAt: r.dismissed_at,
      })),
    });
  });
  app.post('/v1/alerts/:id/dismiss', async (c) => {
    await c.env.DB.prepare('UPDATE alerts SET dismissed_at = ? WHERE id = ?')
      .bind(nowIso(), c.req.param('id'))
      .run();
    return c.json({ ok: true });
  });
  app.get('/v1/recaps', async (c) => {
    const q = c.req.query('kind') ?? c.req.query('period');
    const kind =
      q === 'weekly' || q === 'week'
        ? 'weekly'
        : q === 'monthly' || q === 'month'
          ? 'monthly'
          : undefined;
    return c.json({ recaps: await listRecaps(c.env.DB, kind) });
  });
  app.get('/v1/recurring', async (c) =>
    c.json({ recurring: await selectAll(c.env.DB, recurringTable) }),
  );

  // ---- Connector sync -------------------------------------------------------------
  app.get('/v1/connections', async (c) => {
    const rows = await c.env.DB.prepare('SELECT * FROM connections').all<Record<string, unknown>>();
    return c.json({
      connections: rows.results.map((r) => ({
        ...fromRow(connectionsTable, r),
        accountMappingPending: r.account_review != null,
      })),
    });
  });
  app.post('/v1/connections/:id/account-mapping/preview', async (c) =>
    c.json(await reviewAccountMapping(c.env, c.req.param('id'), c.get('deps'))),
  );
  app.post('/v1/connections/:id/account-mapping/commit', async (c) =>
    c.json(
      await reviewAccountMapping(
        c.env,
        c.req.param('id'),
        c.get('deps'),
        await body(c, accountMappingSchema),
      ),
    ),
  );
  // ?force=true syncs a connection that needs repair (right after it was repaired) or refreshes a property value early.
  app.post('/v1/connections/:id/sync', async (c) => {
    const report = await syncConnection(c.env, c.req.param('id'), {
      fetch: c.get('deps').fetch,
      now: c.get('deps').now,
      force: c.req.query('force') === 'true',
    });
    return c.json(report, report.outcome === 'error' ? 502 : 200);
  });

  // ---- MCP OAuth clients (fallback when an assistant can't self-register) ----
  app.post('/v1/mcp/clients', async (c) => {
    const result = await registerAssistant(
      c.env,
      await body(c, registrationSchema),
      c.get('deps').now?.() ?? new Date(),
    );
    c.header('Cache-Control', 'private, no-store');
    return c.json(result, result.replayed ? 200 : 201);
  });

  // ---- Local development ----------------------------------------------------------
  app.post('/v1/dev/bank-reviews', async (c) => {
    if (!localSampleSeedEnabled(c.env)) throw notFound();
    const result = await seedBankReview(
      c.env.DB,
      await body(c, sampleReviewSchema),
      nowIso(c.get('deps').now?.()),
    );
    return c.json(result, result.created ? 201 : 200);
  });
  app.post('/v1/dev/seed', async (c) => {
    if (c.env.ALLOW_SAMPLE_SEED !== 'true') throw notFound();
    const data = createSampleData();
    await loadDatasetIntoDb(c.env.DB, data);
    return c.json({ accounts: data.accounts.length, transactions: data.transactions.length }, 201);
  });

  return app;
}
