import { z } from 'zod';
import { normalizeAiStatement, type CurrencyCode } from '@manaclaude/shared';
import { completeJson, type AiClient, type JsonSchema } from '../ai/provider';

export const STATEMENT_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    accountName: { type: ['string', 'null'] },
    accountMask: { type: ['string', 'null'], description: 'Last 4 digits only' },
    currency: { type: ['string', 'null'], description: 'ISO code like INR or USD' },
    periodStart: { type: ['string', 'null'] },
    periodEnd: { type: ['string', 'null'] },
    openingBalance: { type: ['string', 'null'] },
    closingBalance: { type: ['string', 'null'] },
    transactions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          date: { type: 'string' },
          description: { type: 'string' },
          debit: { type: ['string', 'null'] },
          credit: { type: ['string', 'null'] },
          balance: { type: ['string', 'null'] },
        },
        required: ['date', 'description', 'debit', 'credit', 'balance'],
      },
    },
  },
  required: [
    'accountName',
    'accountMask',
    'currency',
    'periodStart',
    'periodEnd',
    'openingBalance',
    'closingBalance',
    'transactions',
  ],
};

const SYSTEM = `You read bank and credit card statements (including Indian NRE and NRO statements) and return their transactions as JSON.
Rules:
- Copy every transaction row in order. Do not invent, merge or skip rows.
- Copy amounts exactly as printed, as strings, without currency symbols. Put money out in "debit" and money in in "credit".
- Copy dates exactly as printed.
- accountMask is the last 4 digits of the account number, never the full number.
- Use null when the statement does not show a value.`;

// Keep only statement fields used by the parser. Never persist an arbitrary
// provider response, a full account number, or a resolved account ID here.
const field = z.string().nullish();
const readingSchema = z.object({
  currency: field,
  periodStart: field,
  periodEnd: field,
  openingBalance: field,
  closingBalance: field,
  transactions: z.array(
    z.object({
      date: field,
      description: field,
      amount: field,
      debit: field,
      credit: field,
    }),
  ),
});

/** Capture the ordered reading before filtering dates or resolving duplicates.
 * Re-parse dates and amounts with the current fallback when the file omits currency. */
export async function readStatement(
  db: D1Database,
  sha256: string,
  ai: () => Promise<AiClient>,
  pdf: Uint8Array<ArrayBuffer>,
  fileName: string,
  fallbackCurrency: CurrencyCode,
) {
  const saved = await db
    .prepare(
      `SELECT pdf_reading FROM imports
    WHERE sha256 = ? AND format = 'pdf' AND pdf_reading IS NOT NULL ORDER BY rowid LIMIT 1`,
    )
    .bind(sha256)
    .first<string>('pdf_reading');
  const json: unknown = saved
    ? JSON.parse(saved)
    : await completeJson(await ai(), {
        system: SYSTEM,
        prompt: 'Extract the account details and every transaction from this statement.',
        schema: STATEMENT_SCHEMA,
        pdf: { data: pdf, fileName },
        maxTokens: 8000,
      });
  const result = readingSchema.safeParse(json);
  if (!result.success) throw new Error('Could not read the transaction list from the statement.');
  const statement = normalizeAiStatement(result.data, fallbackCurrency);
  const pdfReading = saved ?? (statement.rows.length ? JSON.stringify(result.data) : null);
  return { statement, pdfReading };
}
