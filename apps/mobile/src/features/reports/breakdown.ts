import {
  isPersonTag,
  UNCATEGORIZED,
  type ColorSlot,
  type Id,
  type MinorUnits,
  type Tag,
  type TransactionFilter,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import type { IconName } from '../../design/components/Icon';
import { ACCOUNT_COLOR } from '../accounts/accountTypes';
import type { Counted } from './counted';

/** What a report can be sorted by, besides categories in their groups. */
export type PartBy = 'shop' | 'account' | 'tag';

/** One shop, account or tag in a report. */
export interface Part {
  key: string;
  name: string;
  amount: MinorUnits;
  /** The same in the period before; null when there is nothing to compare with. */
  previous: MinorUnits | null;
  /** Of the whole side, 0 to 1; null when that isn't above zero. */
  share: number | null;
  /** How many transactions it is made of. */
  count: number;
  icon: IconName;
  color: ColorSlot;
  /** The list of transactions behind it; the dates are added by the page. */
  filter: Partial<TransactionFilter>;
}

const NO_TAG = 'none';

/** The shop as the list of transactions names it: a split goes by the name of the whole. */
function shopOf(c: Counted, lookups: Pick<Lookups, 'transactionsById'>): string {
  const { splitParentId, name } = c.txn;
  return (splitParentId ? lookups.transactionsById.get(splitParentId)?.name : undefined) ?? name;
}

function keysOf(by: PartBy, c: Counted, lookups: Pick<Lookups, 'transactionsById'>): string[] {
  if (by === 'account') return [c.txn.accountId];
  if (by === 'shop') return [shopOf(c, lookups)];
  const tags = c.txn.tagIds.filter((id) => !isPersonTag(id));
  return tags.length > 0 ? tags : [NO_TAG];
}

/**
 * One side of a report by shop, account or tag, biggest first. A purchase
 * with two tags counts in both, so tags can add up to more than the total.
 */
export function partsBy(
  by: PartBy,
  side: Counted['side'],
  now: readonly Counted[],
  before: readonly Counted[] | null,
  lookups: Pick<Lookups, 'transactionsById' | 'accountsById' | 'categoriesById'>,
  tags: readonly Tag[],
): Part[] {
  interface Sum {
    amount: number;
    count: number;
    byCategory: Map<Id, number>;
  }
  const sums = new Map<string, Sum>();
  let total = 0;
  for (const c of now) {
    if (c.side !== side) continue;
    total += c.amount;
    for (const key of keysOf(by, c, lookups)) {
      let s = sums.get(key);
      if (!s) sums.set(key, (s = { amount: 0, count: 0, byCategory: new Map() }));
      s.amount += c.amount;
      s.count += 1;
      const category = c.txn.categoryId ?? UNCATEGORIZED;
      s.byCategory.set(category, (s.byCategory.get(category) ?? 0) + Math.abs(c.amount));
    }
  }
  const earlier = new Map<string, number>();
  for (const c of before ?? [])
    if (c.side === side)
      for (const key of keysOf(by, c, lookups))
        earlier.set(key, (earlier.get(key) ?? 0) + c.amount);

  const tagsById = new Map(tags.map((t) => [t.id, t]));
  return [...sums.entries()]
    .filter(([, s]) => s.amount !== 0)
    .map(([key, s]) => ({
      key,
      amount: s.amount,
      previous: before === null ? null : (earlier.get(key) ?? 0),
      share: total > 0 ? s.amount / total : null,
      count: s.count,
      ...look(by, key, s.byCategory),
    }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  function look(
    of: PartBy,
    key: string,
    byCategory: ReadonlyMap<Id, number>,
  ): Pick<Part, 'name' | 'icon' | 'color' | 'filter'> {
    if (of === 'account') {
      const account = lookups.accountsById.get(key);
      return {
        name: account?.name ?? 'An account that is gone',
        icon: 'landmark',
        color: account ? ACCOUNT_COLOR[account.type] : 'c12',
        filter: { accountIds: [key] },
      };
    }
    if (of === 'tag') {
      const tag = tagsById.get(key);
      return {
        name: tag?.name ?? 'No tag',
        icon: 'tag',
        color: tag?.color ?? 'c12',
        filter: tag ? { tagIds: [key] } : {},
      };
    }
    // A shop looks like the category most of its money is in.
    const [top] = [...byCategory.entries()].sort((a, b) => b[1] - a[1]);
    const category = top ? lookups.categoriesById.get(top[0]) : undefined;
    return {
      name: key,
      icon: category?.icon ?? 'circle',
      color: category?.color ?? 'c12',
      filter: { names: [key] },
    };
  }
}
