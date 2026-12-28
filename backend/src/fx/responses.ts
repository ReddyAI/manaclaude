import { parseDateWithFormat, parseFrankfurter, parseOpenExchangeRates } from '@manaclaude/shared';

/** A source of exchange rates is down or turns us away. The next run asks again. */
export class RatesUnavailable extends Error {
  override name = 'RatesUnavailable';
}

/** Cap the decoded stream, including replies without Content-Length. */
export async function rateBody(response: Response, limit: number): Promise<unknown> {
  if (!response.ok) throw new RatesUnavailable(`FX returned HTTP ${response.status}`);
  if (!response.body) throw new Error('Empty FX response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > limit) throw new Error('FX response too large');
      body += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode()) as unknown;
  } finally {
    await reader.cancel();
  }
}

export function validRateTable(rates: unknown) {
  return (
    rates !== null &&
    typeof rates === 'object' &&
    !Array.isArray(rates) &&
    Object.values(rates).every(
      (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
    )
  );
}

export function validDay(day: unknown): day is string {
  return (
    typeof day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    parseDateWithFormat(day, 'YYYY-MM-DD') === day
  );
}

/** One unit of USD, a flat rate table and the provider's own publication time.
 * Frankfurter supplies a day, OXR supplies the actual second. */
export async function latestQuotes(
  response: Response,
  oxr: boolean,
  quotes: readonly string[],
  now: Date,
) {
  const data = await rateBody(response, 32_768);
  if (
    !data ||
    typeof data !== 'object' ||
    !('base' in data) ||
    data.base !== 'USD' ||
    ('amount' in data && data.amount !== 1) ||
    !('rates' in data) ||
    !validRateTable(data.rates)
  )
    throw new Error('Invalid latest FX response');
  if (oxr) {
    if (
      !('timestamp' in data) ||
      typeof data.timestamp !== 'number' ||
      !Number.isSafeInteger(data.timestamp) ||
      data.timestamp <= 0 ||
      data.timestamp * 1000 > now.getTime()
    )
      throw new Error('Invalid latest FX timestamp');
    return parseOpenExchangeRates(data, quotes);
  }
  if (!('date' in data) || !validDay(data.date) || data.date > now.toISOString().slice(0, 10))
    throw new Error('Invalid latest FX date');
  return parseFrankfurter(data, quotes);
}
