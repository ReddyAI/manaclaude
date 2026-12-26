import type { Id, MinorUnits } from '../model/common';
import type { ShareSplit } from '../model/sharing';
import type { SplitLineInput, Transaction } from '../model/transaction';
import { allocate } from '../money/money';

/**
 * Dividing a purchase with other people. Your part keeps its category and
 * counts as your spending. Everyone else's part is money you put up for them:
 * a split line of kind "transfer" with that person's tag, so no report or
 * budget counts it and the ledger knows who owes it.
 */

/** Each part, with the sign of `total`. The odd cents go to you, so nobody is asked for more. */
export function divide(
  total: MinorUnits,
  split: ShareSplit,
): { mine: MinorUnits; others: { person: Id; amount: MinorUnits }[] } {
  const [mine = 0, ...rest] = allocate(total, [split.mine, ...split.others.map((o) => o.weight)]);
  return {
    mine,
    others: split.others.map((o, i) => ({ person: o.person, amount: rest[i] ?? 0 })),
  };
}

/** Why a purchase can't be divided, or null when it can. A pending one can be: it waits. */
export function whyNotShared(txn: Transaction): string | null {
  if (txn.splitParentId) return 'This is a part of a split. Share the whole purchase instead.';
  if (txn.isSplitParent) return 'This purchase is split already. Undo the split to share it.';
  if (txn.transferLinkId) return 'A transfer between your own accounts is not a shared cost.';
  if (txn.kind !== 'regular') return 'Only a purchase or a refund can be shared.';
  if (txn.excluded) return 'This one is left out of reports. Count it again to share it.';
  if (Math.abs(txn.amount) < 2) return 'This amount is too small to share.';
  return null;
}

export interface OthersParts {
  /** What to call each person's part, by their tag's id. */
  nameOf: (person: Id) => string;
  /** The category of the parts that are not yours. */
  othersCategoryId: Id | null;
}

/** The split line that puts part of a purchase on someone's account. */
export function personLine(
  whole: Transaction,
  person: Id,
  amount: MinorUnits,
  options: OthersParts,
): SplitLineInput {
  return {
    amount,
    categoryId: options.othersCategoryId,
    name: `${options.nameOf(person)}'s share of ${whole.name}`.slice(0, 200),
    kind: 'transfer',
    tagIds: [person],
  };
}

/**
 * The split lines for a purchase. Parts that come to nothing are left out, so
 * a purchase that is all one other person's gives a single line.
 */
export function shareLines(
  whole: Transaction,
  split: ShareSplit,
  options: OthersParts & {
    /** What your part already says, when a purchase is divided in another way. */
    mine?: Pick<Transaction, 'categoryId' | 'tagIds' | 'notes'>;
  },
): SplitLineInput[] {
  const { mine, others } = divide(whole.amount, split);
  const lines: SplitLineInput[] = [];
  if (mine !== 0)
    lines.push({
      amount: mine,
      categoryId: (options.mine ?? whole).categoryId,
      ...(options.mine ? { tagIds: [...options.mine.tagIds] } : {}),
      ...(options.mine?.notes ? { notes: options.mine.notes } : {}),
    });
  for (const { person, amount } of others)
    if (amount !== 0) lines.push(personLine(whole, person, amount, options));
  return lines;
}

function divisor(a: number, b: number): number {
  return b === 0 ? a : divisor(b, a % b);
}

/** 7000 and 3000 become 7 and 3, so a kept choice reads the same however it was given. */
export function smallestWeights(weights: readonly number[]): number[] {
  const by = weights.reduce(divisor, 0);
  return by > 1 ? weights.map((w) => w / by) : [...weights];
}

/** Everyone in a split pays the same. */
export function isEqualSplit(split: ShareSplit): boolean {
  const weights = split.others.map((o) => o.weight);
  if (split.mine > 0) weights.push(split.mine);
  return weights.every((w) => w === weights[0]);
}
