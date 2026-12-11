import {
  addDec,
  mulDec,
  subDec,
  type InvestmentActivity,
  type ProviderActivity,
} from '@manaclaude/shared';
import { toLocalDate } from '../../util/dates';
import { absDecimal, toDecimalString, toMinor } from '../../util/decimal';

const ID = /^[A-Za-z0-9_-]+$/;
const PRODUCT = /^([A-Z0-9]+)-([A-Z0-9]+)$/;
const FILL_ID = /^coinbase_fill:([^:]+):[^:]+$/;

export interface CoinbaseAdvancedLedgerRow {
  id: string;
  status?: string;
  amount?: { amount: string; currency: string };
  created_at: string;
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
  // The quote wallet can report the other leg of the same fill. The investment
  // model also needs one cash currency for the holding and all its lots.
  if (
    !product ||
    product[1] !== wallet ||
    product[2] !== currency ||
    wallet === currency ||
    row.amount?.currency !== wallet
  )
    return null;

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

  const type = quantityDelta.startsWith('-') ? 'sell' : 'buy';
  const side = fill?.order_side;
  if (side != null && (typeof side !== 'string' || side.toLowerCase() !== type)) return null;

  const quantity = absDecimal(quantityDelta);
  const gross = mulDec(quantity, price);
  const net = type === 'buy' ? subDec('0', addDec(gross, commission)) : subDec(gross, commission);
  if (gross === '0' || (type === 'sell' && net.startsWith('-'))) return null;
  const amount = toMinor(net, currency);
  const fees = toMinor(commission, currency);
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(fees)) return null;

  return {
    externalId: `coinbase_fill:${orderId}:${row.id}`,
    accountExternalId: accountId,
    symbol: wallet,
    type,
    date,
    quantity,
    price,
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
  const fillOrder = FILL_ID.exec(trade.externalId)?.[1];
  return {
    key: `${accountId}\u0000${trade.type}\u0000${fillOrder ?? trade.externalId}`,
    fill: Boolean(fillOrder),
  };
}

/** Preserve the representation already saved for an order. For a new overlap, use the retail order. */
export function reconcileCoinbaseFills(
  incoming: readonly ProviderActivity[],
  stored: readonly InvestmentActivity[],
  accounts: ReadonlyMap<string, string>,
): readonly ProviderActivity[] {
  const useFills = new Map<string, boolean>();
  for (const activity of stored) {
    if (activity.source !== 'connector') continue;
    const identity = orderIdentity(activity.accountId, activity);
    if (identity && !useFills.has(identity.key)) useFills.set(identity.key, identity.fill);
  }
  const candidates = incoming.map((activity) => ({
    activity,
    identity: orderIdentity(accounts.get(activity.accountExternalId), activity),
  }));
  for (const { identity } of candidates) {
    if (identity && !identity.fill && !useFills.has(identity.key))
      useFills.set(identity.key, false);
  }
  return candidates
    .filter(({ identity }) => !identity || (useFills.get(identity.key) ?? true) === identity.fill)
    .map(({ activity }) => activity);
}
