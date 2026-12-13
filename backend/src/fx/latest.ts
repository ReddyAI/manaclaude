import { DEFAULT_FX_QUOTES } from '@manaclaude/shared';
import type { Env } from '../env';
import { bulkInsertSpecs, runSpecs } from '../db/bulk';
import { fxRatesTable } from '../db/tables';
import { FRANKFURTER_URL, nextQuote } from './backfill';
import { OXR_LATEST_URL } from './service';

import { latestQuotes } from './responses';

type Source = 'frankfurter_ecb' | 'openexchangerates';

/** Defaults plus one cyclic discovered currency; no DISTINCT account inventory. */
export async function fetchScheduledLatest(
  env: Env,
  source: Source,
  doFetch: typeof fetch = fetch,
  now = new Date(),
) {
  if (source === 'openexchangerates' && !env.OXR_APP_ID) return 0;
  const after =
    (await env.DB.prepare('SELECT last_quote FROM fx_latest_progress WHERE source = ?')
      .bind(source)
      .first<string>('last_quote')) ?? '';
  const quote = (await nextQuote(env.DB, after)) ?? (await nextQuote(env.DB, '')) ?? '';
  const quotes = [...new Set([...DEFAULT_FX_QUOTES, quote])].filter(
    (q) => q && q !== 'USD' && /^[A-Z]{3}$/.test(q),
  );
  const progress = {
    sql: `INSERT INTO fx_latest_progress (source, last_quote) VALUES (?, ?)
    ON CONFLICT(source) DO UPDATE SET last_quote = excluded.last_quote`,
    params: [source, quote],
    rows: 1,
  };
  try {
    const signal = AbortSignal.timeout(30_000);
    // Request the bounded latest table, then select our quotes. Filtering the
    // URL by a provider-unsupported symbol can reject every supported quote too.
    const url =
      source === 'openexchangerates'
        ? `${OXR_LATEST_URL}?app_id=${encodeURIComponent(env.OXR_APP_ID!)}`
        : `${FRANKFURTER_URL}/latest?base=USD`;
    const response = await doFetch(url, {
      signal,
      redirect: 'error',
      headers: { accept: 'application/json' },
    });
    const rates = await latestQuotes(response, source === 'openexchangerates', quotes, now);
    const specs = bulkInsertSpecs(fxRatesTable, rates, 'upsert').map((s) => ({
      ...s,
      sql: `${s.sql} WHERE excluded.as_of >= fx_rates.as_of`,
    }));
    await runSpecs(env.DB, [...specs, progress]);
    return rates.length;
  } catch (error) {
    // A provider-unsupported currency must not starve later discovery.
    await runSpecs(env.DB, [progress]);
    throw error;
  }
}
