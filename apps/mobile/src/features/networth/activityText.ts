import {
  decToNumber,
  type ColorSlot,
  type InvestmentActivity,
  type InvestmentActivityType,
} from '@manaclaude/shared';
import type { IconName } from '../../design/components/Icon';
import { price, qty } from './assetClass';

/** The kinds of activity as the page filters them. */
export const ACTIVITY_KINDS = ['buys', 'sales', 'income', 'other'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const KIND_LABEL: Record<ActivityKind, string> = {
  buys: 'Buys',
  sales: 'Sales',
  income: 'Dividends',
  other: 'Other',
};

export function kindOf(type: InvestmentActivityType): ActivityKind {
  if (type === 'buy' || type === 'reinvest') return 'buys';
  if (type === 'sell') return 'sales';
  return type === 'dividend' || type === 'interest' ? 'income' : 'other';
}

export const KIND_LOOK: Record<ActivityKind, { icon: IconName; color: ColorSlot }> = {
  buys: { icon: 'plus', color: 'c1' },
  sales: { icon: 'minus', color: 'c2' },
  income: { icon: 'coins', color: 'c5' },
  other: { icon: 'arrow-left-right', color: 'c12' },
};

const WORDS: Record<InvestmentActivityType, { on: (symbol: string) => string; bare: string }> = {
  buy: { on: (s) => `Bought ${s}`, bare: 'Bought' },
  sell: { on: (s) => `Sold ${s}`, bare: 'Sold' },
  reinvest: { on: (s) => `Reinvested in ${s}`, bare: 'Reinvested' },
  dividend: { on: (s) => `Dividend from ${s}`, bare: 'Dividend' },
  interest: { on: (s) => `Interest from ${s}`, bare: 'Interest' },
  split: { on: (s) => `${s} split`, bare: 'Split' },
  transfer_in: { on: (s) => `${s} moved in`, bare: 'Moved in' },
  transfer_out: { on: (s) => `${s} moved out`, bare: 'Moved out' },
  fee: { on: (s) => `Fee for ${s}`, bare: 'Fee' },
  contribution: { on: (s) => `${s} added`, bare: 'Money added' },
  withdrawal: { on: (s) => `${s} taken out`, bare: 'Money taken out' },
};

/** "10 for 1", or "1 for 10" for one that makes fewer units of them. */
function splitText(ratio: number): string {
  const say = (n: number) => String(+n.toFixed(4));
  return ratio >= 1 ? `${say(ratio)} for 1` : `1 for ${say(1 / ratio)}`;
}

/** What happened in a few words: "Bought VTI", and "12 at $305.10" beside it. */
export function activityText(
  a: InvestmentActivity,
  /** Left out on the page of the security itself. */
  symbol?: string,
): { title: string; detail: string | null } {
  const words = WORDS[a.type];
  const title = symbol ? words.on(symbol) : words.bare;
  if (a.type === 'split')
    return { title, detail: a.splitRatio ? splitText(decToNumber(a.splitRatio)) : null };
  if (!a.quantity || decToNumber(a.quantity) === 0) return { title, detail: null };
  const each = a.price && decToNumber(a.price) > 0 ? decToNumber(a.price) : null;
  return {
    title,
    detail: `${qty(a.quantity)}${each === null ? '' : ` at ${price(each, a.currency)}`}`,
  };
}
