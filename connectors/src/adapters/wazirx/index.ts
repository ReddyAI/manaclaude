import { addDec, cmpDec, mulDec, valueInMinor } from '@manaclaude/shared';
import type { Connection, ConnectorContext, SyncResult } from '@manaclaude/shared';
import { HttpClient } from '../../http';
import { hmac, toHex } from '../../util/crypto';
import { sinceCursor, encodeCursor, parseCursor } from '../../util/cursor';
import { todayUtc, toLocalDate } from '../../util/dates';
import { negate, toDecimalString, toMinor } from '../../util/decimal';
import {
  connectionSecret,
  defineAdapter,
  emptyResult,
  holdingsSnapshot,
  providerAccount,
} from '../../kit';
import { ProviderDataError } from '../../errors';

/**
 * WazirX (https://docs.wazirx.com), personal read-only API key. India, INR.
 * Not in Sure; written from WazirX's REST docs.
 *
 * - Secrets: WAZIRX_API_KEY, WAZIRX_API_SECRET (per login).
 * - Signing: signed endpoints take `timestamp` and `recvWindow` in the query and
 *   `signature` = hex HMAC-SHA256(secret, query string), plus header X-Api-Key.
 * - One INR crypto account per connection: free INR is cash, every other asset
 *   with a balance is a holding priced from the public ticker list (<asset>inr,
 *   or <asset>usdt converted at usdtinr).
 * - Trades come from /myTrades per traded market; buys are cash out, sells cash in.
 * - Repair: 401, 403, or error code 2112 (invalid API key) / signature errors.
 */

export const WAZIRX_API = 'https://api.wazirx.com/sapi/v1';
const RECV_WINDOW = 10_000;

interface WxFund {
  asset: string;
  free: string;
  locked: string;
}
interface WxTicker {
  symbol: string;
  lastPrice: string;
}
interface WxTrade {
  id: number | string;
  symbol: string;
  price: string;
  qty: string;
  quoteQty: string;
  time: number;
  isBuyer: boolean;
}

function client(ctx: ConnectorContext): HttpClient {
  const key = connectionSecret(ctx, 'WAZIRX_API_KEY', 'WazirX');
  return new HttpClient(ctx, {
    provider: 'WazirX',
    baseUrl: WAZIRX_API,
    headers: { 'X-Api-Key': key },
    needsRepair: (_status, body) => {
      const code = (body as { code?: number } | null)?.code;
      return code === 2112 || code === 2113 ? 'the API key was rejected' : null;
    },
  });
}

async function signedGet<T>(
  ctx: ConnectorContext,
  http: HttpClient,
  path: string,
  params: Record<string, string | number> = {},
): Promise<T> {
  const secret = connectionSecret(ctx, 'WAZIRX_API_SECRET', 'WazirX');
  const query = new URLSearchParams(
    Object.entries({ ...params, recvWindow: RECV_WINDOW, timestamp: ctx.now().getTime() }).map(
      ([k, v]) => [k, String(v)],
    ),
  ).toString();
  const signature = toHex(await hmac('SHA-256', secret, query));
  return http.get<T>(`${path}?${query}&signature=${signature}`);
}

// WazirX's spot collection documents newest-first myTrades (maximum 1,000),
// millisecond trade filters and second-based kline filters. Include the
// boundary millisecond on the next request so tied fills are not lost.
const PAGE = 1000;
const MAX_PAGES = 12;
const quoteCodes = ['inr', 'usdt', 'btc', 'wrx'];
interface HistoryCursor {
  market: string;
  endTime?: number;
}
async function history(
  ctx: ConnectorContext,
  http: HttpClient,
  connection: Connection,
  markets: string[],
  accountExternalId: string,
  result: SyncResult,
) {
  const cursor = parseCursor<{ wazirx?: HistoryCursor }>(connection.syncCursor)?.wazirx;
  const start = cursor ? markets.findIndex((s) => s >= cursor.market) : 0;
  let pages = 0;
  const seen = new Map<string, string>();
  const prices = new Map<string, string>();
  async function historicalRate(quote: string, time: number) {
    if (quote === 'inr') return '1';
    const day = toLocalDate(time)!;
    const key = quote + day;
    if (!prices.has(key)) {
      // Trade pages run backwards. Cache the preceding days, not future candles.
      const dayStart = Math.floor(Date.parse(day) / 1000);
      const startTime = dayStart - 399 * 86400;
      const endTime = Math.min(dayStart + 86400 - 1, Math.floor(ctx.now().getTime() / 1000));
      const candles = await http.get<unknown>('/klines', {
        symbol: quote + 'inr',
        interval: '1d',
        startTime,
        endTime,
        limit: 500,
      });
      if (!Array.isArray(candles)) throw new ProviderDataError('WazirX', 'historical prices');
      for (const row of candles) {
        if (
          !Array.isArray(row) ||
          !Number.isSafeInteger(row[0]) ||
          !['string', 'number'].includes(typeof row[4])
        )
          continue;
        const price = toDecimalString(row[4]);
        if (price && price !== '0' && !price.startsWith('-'))
          prices.set(quote + toLocalDate(row[0]), price);
      }
    }
    const rate = prices.get(key);
    if (!rate) throw new ProviderDataError('WazirX', 'missing historical INR price');
    return rate;
  }
  for (const symbol of start < 0 ? [] : markets.slice(start)) {
    let endTime = cursor?.market === symbol ? cursor.endTime : undefined;
    const quote = quoteCodes.find((q) => symbol.endsWith(q))!;
    for (;;) {
      if (pages++ >= MAX_PAGES || seen.size >= 3000) {
        return encodeCursor({ wazirx: { market: symbol, endTime } });
      }
      const rows = await signedGet<WxTrade[]>(ctx, http, '/myTrades', {
        symbol,
        limit: PAGE,
        ...(endTime !== undefined ? { endTime } : {}),
      });
      if (!Array.isArray(rows) || rows.length > PAGE)
        throw new ProviderDataError('WazirX', 'trades');
      let oldest = Infinity;
      for (const row of rows) {
        if (
          row?.symbol?.toLowerCase() !== symbol ||
          !Number.isSafeInteger(row.time) ||
          row.time < 1e11 ||
          (endTime !== undefined && row.time > endTime) ||
          typeof row.isBuyer !== 'boolean' ||
          !(typeof row.id === 'string'
            ? /^[a-zA-Z0-9-]+$/.test(row.id)
            : Number.isSafeInteger(row.id))
        )
          throw new ProviderDataError('WazirX', 'trade identity');
        oldest = Math.min(oldest, row.time);
        const externalId = 'wx_' + symbol + '_' + row.id;
        const identity = JSON.stringify([row.time, row.qty, row.quoteQty, row.price, row.isBuyer]);
        if (seen.has(externalId)) {
          if (seen.get(externalId) !== identity)
            throw new ProviderDataError('WazirX', 'conflicting trades');
          continue;
        }
        seen.set(externalId, identity);
        const quantity = toDecimalString(row.qty),
          price = toDecimalString(row.price),
          total = toDecimalString(row.quoteQty);
        if (
          !quantity ||
          !price ||
          !total ||
          [quantity, price, total].some((n) => n === '0' || n.startsWith('-'))
        )
          throw new ProviderDataError('WazirX', 'trade amounts');
        const rate = await historicalRate(quote, row.time);
        const amount = toMinor(mulDec(total, rate), 'INR');
        if (!Number.isSafeInteger(amount)) throw new ProviderDataError('WazirX', 'trade value');
        result.activities.push({
          externalId,
          accountExternalId,
          symbol: symbol.slice(0, -quote.length).toUpperCase(),
          type: row.isBuyer ? 'buy' : 'sell',
          date: toLocalDate(row.time)!,
          quantity,
          price: mulDec(price, rate),
          amount: row.isBuyer ? negate(amount) : amount,
          fees: 0,
          currency: 'INR',
          splitRatio: null,
        });
        // A crypto pair also disposes of or acquires the quoted units.
        if (quote !== 'inr')
          result.activities.push({
            externalId: externalId + ':quote',
            accountExternalId,
            symbol: quote.toUpperCase(),
            type: row.isBuyer ? 'sell' : 'buy',
            date: toLocalDate(row.time)!,
            quantity: total,
            price: rate,
            amount: row.isBuyer ? amount : negate(amount),
            fees: 0,
            currency: 'INR',
            splitRatio: null,
          });
      }
      if (rows.length < PAGE) break;
      if (endTime !== undefined && oldest >= endTime)
        throw new ProviderDataError('WazirX', 'trade pagination stalled');
      endTime = oldest;
    }
  }
  return sinceCursor(todayUtc(ctx.now()));
}

export async function syncWazirX(
  ctx: ConnectorContext,
  connection: Connection,
): Promise<SyncResult> {
  const http = client(ctx);
  const result = emptyResult();

  // One account per login: the connection id keeps a second login of the same exchange from colliding.
  const accountId = `wazirx_main_${connection.id}`;

  const funds = await signedGet<WxFund[]>(ctx, http, '/funds');
  if (!Array.isArray(funds)) throw new ProviderDataError('WazirX', 'funds');
  const tickers = await http.get<WxTicker[]>('/tickers/24hr');
  const last = new Map(
    (Array.isArray(tickers) ? tickers : []).map((t) => [t.symbol.toLowerCase(), t.lastPrice]),
  );
  const positiveQuote = (market: string) => {
    const price = toDecimalString(last.get(market));
    return price && cmpDec(price, '0') > 0 ? price : null;
  };
  const usdtInr = positiveQuote('usdtinr');

  let cash = 0;
  let value = 0;
  // Tickers include both quote markets and assets with no current balance.
  if (!Array.isArray(tickers) || !last.size) throw new ProviderDataError('WazirX', 'tickers');
  const markets = [...last.keys()]
    .filter(
      (s) => /^[a-z0-9]+$/.test(s) && quoteCodes.some((q) => s.length > q.length && s.endsWith(q)),
    )
    .sort();
  const seen = new Set<string>();
  let partial = false;
  for (const f of funds) {
    const asset = f.asset.toLowerCase();
    if (!asset || seen.has(asset)) throw new ProviderDataError('WazirX', 'funds');
    seen.add(asset);
    const free = toDecimalString(f.free),
      locked = toDecimalString(f.locked);
    if (!free || !locked) throw new ProviderDataError('WazirX', 'balance');
    const qty = addDec(free, locked);
    if (qty === '0') continue;
    if (asset === 'inr') {
      cash += toMinor(qty, 'INR');
      continue;
    }
    let price = positiveQuote(asset + 'inr');
    const other = positiveQuote(asset + 'usdt');
    if (!price && usdtInr && other) price = mulDec(other, usdtInr);
    if (!price || price === '0') {
      partial = true;
      continue;
    }

    result.holdings.push({
      accountExternalId: accountId,
      symbol: asset.toUpperCase(),
      name: asset.toUpperCase(),
      securityType: 'crypto',
      exchange: 'CRYPTO',
      quantity: qty,
      price,
      currency: 'INR',
      costBasis: null,
      lots: null,
    });
    value += valueInMinor(qty, price, 'INR');
  }
  if (partial) holdingsSnapshot(result, accountId, 'partial');
  result.accounts.push(
    providerAccount({
      externalId: accountId,
      name: 'WazirX',
      institutionName: 'WazirX',
      type: 'crypto',
      currency: 'INR',
      balance: value + cash,
    }),
  );

  result.nextCursor = await history(ctx, http, connection, markets, accountId, result);
  return result;
}

export const wazirxAdapter = defineAdapter({
  id: 'wazirx',
  sync: syncWazirX,
  probe: async (ctx) => {
    await signedGet(ctx, client(ctx), '/funds');
  },
});
