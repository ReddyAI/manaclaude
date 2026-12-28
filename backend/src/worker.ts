import { addDays, safePath } from '@manaclaude/shared';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { createApp, type AppDeps } from './api/app';
import type { Env } from './env';
import { NIGHTLY_CRON, runNightlyStep } from './nightly';
import { fetchScheduledLatest } from './fx/latest';
import { backfillMissingHistory } from './fx/service';
import { handleAuthorize } from './mcp/authorize';
import { handleMcp } from './mcp/handler';
import type { McpAuthProps } from './mcp/tools';
import { syncDueConnections } from './sync/run';
import { recordDb, type Actor } from './changes/record';
import { operator, readRequest, tracked, maintenanceResponse } from './maintenance';
import { noteProblem, watched } from './problems/own';

/**
 * Connector syncs run on their own cron, a few connections per invocation, so
 * no invocation goes over the Free plan's D1 query limit (wrangler.toml lists it).
 */
export const SYNC_CRON = '*/5 * * * *';

/** The bindings of one invocation, with who is at it noted for the record of changes. */
const recorded = (env: Env, who: Actor['who']): Env => ({
  ...env,
  DB: recordDb(env.DB, { who, request: crypto.randomUUID() }),
});

/**
 * Worker entry point.
 * - /v1/*   the app's API (bearer APP_API_TOKEN), see api/app.ts
 * - /mcp    remote MCP server, Streamable HTTP, OAuth 2.1 (workers-oauth-provider)
 * - /authorize, /token, /register, /.well-known/*  OAuth endpoints
 * - cron    every 5 minutes: connector syncs (unfinished first syncs, then connections due
 *           today), within one invocation's D1 allowance; hourly FX and bounded history;
 *           daily ECB rates and bounded history; offset five-minute maintenance steps
 */
export function createWorker(deps: AppDeps = {}) {
  const app = createApp(deps);

  const defaultHandler = {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === '/authorize') return handleAuthorize(request, env);
      return app.fetch(request, env, ctx);
    },
  };

  const mcpHandler = {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const props = (ctx as ExecutionContext & { props?: McpAuthProps }).props ?? {
        userId: 'owner',
        scopes: ['read'],
      };
      return handleMcp(request, env, props);
    },
  };

  // The provider needs the public URL of /mcp (RFC 9728 resource), so it is
  // built on the first request and reused while PUBLIC_URL stays the same.
  let provider: OAuthProvider<Env> | null = null;
  let providerUrl = '';
  const getProvider = (env: Env): OAuthProvider<Env> => {
    const base = (env.PUBLIC_URL ?? 'http://localhost:8787').replace(/\/$/, '');
    if (provider && providerUrl === base) return provider;
    providerUrl = base;
    provider = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler as never,
      defaultHandler: defaultHandler as never,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/token',
      // Apps that were let in before changes were recorded learn their name when they renew.
      tokenExchangeCallback: async ({ clientId, props, env }) => {
        const known = props as McpAuthProps | undefined;
        if (!known || known.client) return undefined;
        const client = await env.OAUTH_PROVIDER?.lookupClient(clientId).catch(() => null);
        return client?.clientName
          ? { newProps: { ...known, client: client.clientName } }
          : undefined;
      },
      clientRegistrationEndpoint: '/register',
      scopesSupported: ['read', 'write'],
      accessTokenTTL: 3600,
      resourceMetadata: { resource: `${base}/mcp`, resource_name: 'Passbook personal finance' },
    });
    return provider;
  };

  const handler = {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const decorate = (response: Response) => {
        if (response.status === 503 && new URL(request.url).pathname.startsWith('/v1/')) {
          const origins = (env.APP_ORIGIN ?? '*').split(',').map((o) => o.trim());
          const origin = request.headers.get('origin');
          if (origins.includes('*')) response.headers.set('access-control-allow-origin', '*');
          else if (origin && origins.includes(origin))
            response.headers.set('access-control-allow-origin', origin);
        }
        return response;
      };
      try {
        if (new URL(request.url).pathname.startsWith('/__recovery/'))
          return await operator(request, env);
        env = recorded(env, 'you');
        const path = new URL(request.url).pathname;
        if (
          (request.method === 'GET' || request.method === 'HEAD') &&
          ['/v1/dataset', '/v1/categories'].includes(path)
        ) {
          try {
            const response = await tracked(
              env,
              ctx,
              (trackedCtx) =>
                getProvider(env).fetch(request as never, env, trackedCtx) as Promise<Response>,
            );
            if (response.status !== 503) return response;
          } catch {
            /* A read remains safe even if the admission service is unavailable. */
          }
          return (await getProvider(env).fetch(
            request as never,
            { ...env, MAINTENANCE_READ: true },
            ctx,
          )) as Response;
        }
        if (await readRequest(request))
          return (await getProvider(env).fetch(
            request as never,
            { ...env, MAINTENANCE_READ: true },
            ctx,
          )) as Response;
        return decorate(
          await tracked(
            env,
            ctx,
            (trackedCtx) =>
              getProvider(env).fetch(request as never, env, trackedCtx) as Promise<Response>,
          ),
        );
      } catch (e) {
        await noteProblem(e, `${request.method} ${safePath(new URL(request.url).pathname)}`);
        return decorate(maintenanceResponse());
      }
    },

    async scheduled(
      controller: ScheduledController,
      env: Env,
      _ctx: ExecutionContext,
    ): Promise<void> {
      env = recorded(env, controller.cron === SYNC_CRON ? 'sync' : 'night');
      try {
        await tracked(env, _ctx, async (trackedCtx) => {
          const f = deps.fetch ?? fetch;
          if (controller.cron === NIGHTLY_CRON) {
            await runNightlyStep(env, new Date(controller.scheduledTime), deps, trackedCtx).catch(
              (e) => noteProblem(e, 'the night jobs'),
            );
            return;
          }
          if (controller.cron === SYNC_CRON) {
            await syncDueConnections(env, {
              fetch: deps.fetch,
              now: () => new Date(controller.scheduledTime),
            }).catch((e) => noteProblem(e, 'the bank syncs'));
            return;
          }
          const today = new Date(controller.scheduledTime).toISOString().slice(0, 10);
          const backfill = () =>
            backfillMissingHistory(env, f, {
              now: deps.now,
              through: addDays(today, -1),
            }).catch((e) => noteProblem(e, 'the past exchange rates'));
          if (controller.cron === '0 * * * *') {
            await fetchScheduledLatest(
              env,
              'openexchangerates',
              f,
              deps.now?.() ?? new Date(controller.scheduledTime),
            ).catch((e) => noteProblem(e, 'the exchange rates of Open Exchange Rates'));
            await backfill();
            return;
          }
          await fetchScheduledLatest(
            env,
            'frankfurter_ecb',
            f,
            deps.now?.() ?? new Date(controller.scheduledTime),
          ).catch((e) => noteProblem(e, 'the exchange rates of Frankfurter'));
          await backfill();
        });
      } catch {
        console.error('Scheduled admission unavailable; no new work admitted.');
      }
    },
  };
  return {
    fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
      watched(env, ctx, () => handler.fetch(request, env, ctx)),
    scheduled: (controller: ScheduledController, env: Env, ctx: ExecutionContext) =>
      watched(env, ctx, () => handler.scheduled(controller, env, ctx)),
  };
}
