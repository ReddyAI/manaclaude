import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatMoney, type CurrencyCode, type Settings } from '@manaclaude/shared';
import { noteProblem } from '../problems/own';
import { ApiError } from '../util/errors';

/** What the tools take and answer with, the same for reading and for changing. */

export const ymd = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('Date as YYYY-MM-DD');
export const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .describe('Month as YYYY-MM');
/** Something of the user's that a tool finds by either: see names.ts. */
export const said = (what: string) =>
  z.string().trim().min(1).max(100).describe(`${what}: its name or id`);
export const currencyCode = z
  .string()
  .regex(/^[A-Za-z]{3}$/)
  .describe("Three letters. The user's main currency when left out");
/** An amount without a sign: what it is for says which way the money goes. */
export const minorUnits = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

export function result(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data as Record<string, unknown>,
  };
}

export function error(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

/** Money as both minor units and a formatted string, so an assistant can't misread cents. */
export function amount(value: number, currency: string) {
  return { minor: value, currency, formatted: formatMoney(value, currency) };
}

/**
 * Runs a tool and answers with what it gives. What can be put right comes back
 * in plain words, so the assistant tries again or asks. Anything else is
 * noted in Status, and the assistant is told to look before it repeats a change.
 */
export async function answer(tool: string, work: () => Promise<unknown>) {
  try {
    return result(await work());
  } catch (e) {
    if (e instanceof ApiError) return error(e.message);
    await noteProblem(e, `the tool ${tool}`);
    return error(
      'Something went wrong, and a change may or may not have been saved. Look it up before trying again.',
    );
  }
}

export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
/** Adds something new. */
export const ADD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
/** Puts something in place of what was there. The same call again changes nothing more. */
export const CHANGE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/** What a tool in a table works with. */
export interface ToolContext {
  db: D1Database;
  settings: Settings;
  /** The code given, or the user's main currency. */
  currencyOf(code: string | undefined): CurrencyCode;
}

export interface Tool {
  addTo(server: McpServer, ctx: ToolContext): void;
}

/**
 * A tool as a constant. A new server is made for every request, and Cloudflare's
 * free plan gives a request 10 ms of work: what a tool takes is checked by a
 * schema that is built once, when the Worker starts.
 */
export function tool<Shape extends z.ZodRawShape>(
  name: string,
  {
    inputSchema,
    ...about
  }: { title: string; description: string; inputSchema: Shape; annotations: typeof READ },
  run: (args: z.output<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<unknown>,
): Tool {
  type Args = z.output<z.ZodObject<Shape>>;
  const schema: z.ZodType = z.object(inputSchema);
  return {
    addTo: (server, ctx) =>
      void server.registerTool(name, { ...about, inputSchema: schema }, (args) =>
        answer(name, () => run(args as Args, ctx)),
      ),
  };
}
