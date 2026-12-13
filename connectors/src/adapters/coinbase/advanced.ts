import {
  addDec,
  divDec,
  mulDec,
  subDec,
  type InvestmentActivity,
  type ProviderActivity,
} from '@manaclaude/shared';
import { toLocalDate } from '../../util/dates';
import { absDecimal, toDecimalString, toMinor } from '../../util/decimal';

const ID = /^[A-Za-z0-9_-]+$/;
const PRODUCT = /^([A-Z0-9]+)-([A-Z0-9]+)$/;
const FILL_ID = /^coinbase_(fill|quote):([^:]+):[^:]+$/;

export interface CoinbaseAdvancedLedgerRow {
  id: string;
  status?: string;
  amount?: { amount: string; currency: string };
  created_at: string;
  native_amount?: { amount: string; currency: string };
  trade?: { id?: string; fee?: { amount: string; currency: string } | null };
  advanced_trade_fill?: {
    order_id?: string;
    product_id?: string;
    order_side?: string | null;
    fill_price?: string;
    commission?: string;
  };
}

function decimal(value: unknown) {
  return typeof value === 'string' ? toDecimalString(value) : null;
}

export function mapCoinbaseAdvancedFill(
  row: CoinbaseAdvancedLedgerRow,
  accountId: string,
  wallet: string,
  currency: string,
): ProviderActivity | null {
  const fill = row.advanced_trade_fill;
  const orderId = fill?.order_id;
  if (
    row.status !== 'completed' ||
    typeof row.id !== 'string' ||
    !ID.test(row.id) ||
    typeof orderId !== 'string' ||
    !ID.test(orderId)
  )
    return null;

  const product = typeof fill?.product_id === 'string' ? PRODUCT.exec(fill.product_id) : null;
  if (
    !product ||
    product[1] === product[2] ||
    product[1] === currency ||
    row.amount?.currency !== wallet
  )
    return null;
  const base = product[1]!,
    quote = product[2]!;
  const quoteLeg = wallet === quote;
  if (!quoteLeg && wallet !== base) return null;

  const date = typeof row.created_at === 'string' ? toLocalDate(row.created_at) : null;
  const quantityDelta = decimal(row.amount.amount);
  const price = decimal(fill?.fill_price);
  const commission = decimal(fill?.commission);
  if (
    !date ||
    !quantityDelta ||
    quantityDelta === '0' ||
    !price ||
    price === '0' ||
    price.startsWith('-') ||
    commission === null ||
    commission.startsWith('-')
  )
    return null;

  const type = quantityDelta.startsWith('-') !== quoteLeg ? 'sell' : 'buy';
  const side = fill?.order_side;
  if (side != null && (typeof side !== 'string' || side.toLowerCase() !== type)) return null;

  const quantity = quoteLeg ? divDec(absDecimal(quantityDelta), price) : absDecimal(quantityDelta);
  const quoted = quoteLeg ? absDecimal(quantityDelta) : mulDec(quantity, price);
  if (quoted === '0' || quantity === '0') return null;
  // Coinbase reports commission in the product quote. Only cross a non-native
  // quote using that fill's own native valuation and an explicit order side.
  let gross = quoted;
  let fee = commission;
  if (quote !== currency) {
    const valuation = decimal(row.native_amount?.amount);
    if (!side || row.native_amount?.currency !== currency || !valuation || valuation === '0')
      return null;
    gross = absDecimal(valuation);
    fee = divDec(mulDec(commission, gross), quoted);
  }
  const net = type === 'buy' ? subDec('0', addDec(gross, fee)) : subDec(gross, fee);
  if (type === 'sell' && net.startsWith('-')) return null;
  const amount = toMinor(net, currency);
  const fees = toMinor(fee, currency);
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(fees)) return null;

  return {
    externalId: `coinbase_${quoteLeg ? 'quote' : 'fill'}:${orderId}:${row.id}`,
    accountExternalId: accountId,
    symbol: base,
    type,
    date,
    quantity,
    price: quote === currency ? price : divDec(gross, quantity),
    amount,
    fees,
    currency,
    splitRatio: null,
  };
}

function orderIdentity(
  accountId: string | undefined,
  trade: Pick<InvestmentActivity, 'externalId' | 'type'>,
) {
  if (!accountId || !trade.externalId || (trade.type !== 'buy' && trade.type !== 'sell'))
    return null;
  const fill = FILL_ID.exec(trade.externalId);
  return {
    key: `${accountId}\u0000${trade.type}\u0000${fill?.[2] ?? trade.externalId}`,
    rank: fill?.[1] === 'quote' ? 2 : fill ? 1 : 0,
  };
}

/** Preserve the representation already saved for an order. For a new overlap, use the retail order. */
export function reconcileCoinbaseFills(
  incoming: readonly ProviderActivity[],
  stored: readonly InvestmentActivity[],
  accounts: ReadonlyMap<string, string>,
): readonly ProviderActivity[] {
  const useFills = new Map<string, number>();
  for (const activity of stored) {
    if (activity.source !== 'connector') continue;
    const identity = orderIdentity(activity.accountId, activity);
    if (identity && !useFills.has(identity.key)) useFills.set(identity.key, identity.rank);
  }
  const candidates = incoming.map((activity) => ({
    activity,
    identity: orderIdentity(accounts.get(activity.accountExternalId), activity),
  }));
  // Prefer a retail order over base rows over quote rows. Preserve the
  // representation selected on a prior page, including multiple partial fills.
  const preferred = new Map<string, number>();
  for (const { identity } of candidates)
    if (identity)
      preferred.set(identity.key, Math.min(identity.rank, preferred.get(identity.key) ?? 2));
  return candidates
    .filter(
      ({ identity }) =>
        !identity || (useFills.get(identity.key) ?? preferred.get(identity.key)) === identity.rank,
    )
    .map(({ activity }) => activity);
}

/** A conversion has a signed wallet entry per asset. Its native value is
 * historical. Do not infer fees from the spread between the two valuations. */
export function conversionLeg(
  row: CoinbaseAdvancedLedgerRow,
  accountExternalId: string,
  symbol: string,
  currency: string,
  counter = false,
): ProviderActivity | null {
  const conversion = counter ? row.advanced_trade_fill?.order_id : row.trade?.id;
  if (
    !conversion ||
    !ID.test(conversion) ||
    !row.id ||
    !ID.test(row.id) ||
    row.status !== 'completed' ||
    row.amount?.currency !== symbol ||
    row.native_amount?.currency !== currency ||
    symbol === currency
  )
    return null;
  const delta = decimal(row.amount.amount),
    valuation = decimal(row.native_amount.amount);
  const date = toLocalDate(row.created_at);
  if (!delta || !valuation || delta === '0' || valuation === '0' || !date) return null;
  const quantity = absDecimal(delta),
    gross = absDecimal(valuation);
  const type = delta.startsWith('-') ? 'sell' : 'buy';
  const fee = type === 'sell' && !counter ? row.trade?.fee : null;
  const feeValue = fee ? decimal(fee.amount) : '0';
  if (feeValue === null || (fee && fee.currency !== currency && feeValue !== '0')) return null;
  const fees = toMinor(absDecimal(feeValue), currency);
  const total = toMinor(gross, currency);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(fees) || fees > total) return null;
  return {
    externalId: `coinbase_conversion:${conversion}:${row.id}`,
    accountExternalId,
    symbol,
    type,
    date,
    amount: type === 'buy' ? -total : total - fees,
    price: divDec(gross, quantity),
    quantity,
    currency,
    fees,
    splitRatio: null,
  };
}
