import {
  personOn,
  ruleFor,
  shopKey,
  splitOf,
  type CurrencyCode,
  type Id,
  type MinorUnits,
  type SharedPurchase,
  type ShareSplit,
  type Sharing,
  type Transaction,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import { amountText } from '../transactions/edit';
import { resolveParts, switchSplitBy, type SplitBy } from '../transactions/handSplit';

/** What is typed in the share sheet, and how it becomes a `ShareSplit`. */

export type ShareBy = 'equal' | SplitBy;

/** Your own field, among those of people. */
export const ME = 'me';

export interface ShareDraft {
  /** Part of it is yours. */
  me: boolean;
  people: Id[];
  by: ShareBy;
  /** What was typed for each person, and for ME. Empty takes a share of what is left. */
  texts: Readonly<Record<string, string>>;
}

export interface ResolvedShare {
  /** Null while something is missing or wrong. */
  split: ShareSplit | null;
  /** What each pays, without a sign, by person and for ME. */
  sizes: ReadonlyMap<string, MinorUnits | null>;
  problem: string | null;
}

/** You first, then the people in the order they were picked. */
export const shareParts = (draft: ShareDraft): string[] => [
  ...(draft.me ? [ME] : []),
  ...draft.people,
];

function divisor(a: number, b: number): number {
  return b === 0 ? a : divisor(b, a % b);
}

/** 7000 and 3000 become 7 and 3, so a kept choice reads the same however it was typed. */
function smallest(weights: readonly number[]): number[] {
  const by = weights.reduce(divisor, 0);
  return by > 1 ? weights.map((w) => w / by) : [...weights];
}

export function resolveShare(
  amount: MinorUnits,
  currency: CurrencyCode,
  draft: ShareDraft,
  nameOf: (person: Id) => string,
): ResolvedShare {
  const parts = shareParts(draft);
  if (draft.people.length === 0) return { split: null, sizes: new Map(), problem: null };
  const { sizes, weights, problem } = resolveParts(
    Math.abs(amount),
    currency,
    // Equal parts are all empty: they share the whole evenly.
    parts.map((p) => (draft.by === 'equal' ? '' : (draft.texts[p] ?? ''))),
    draft.by === 'percent' ? 'percent' : 'amount',
    (i) => (parts[i] === ME ? 'Your part' : `${nameOf(parts[i]!)}'s part`),
  );
  const byPart = new Map(parts.map((p, i) => [p, sizes[i] ?? null]));
  if (!weights) return { split: null, sizes: byPart, problem };
  const w = draft.by === 'equal' ? parts.map(() => 1) : smallest(weights);
  return {
    split: {
      mine: draft.me ? (w[0] ?? 0) : 0,
      others: draft.people.map((person, i) => ({ person, weight: w[i + (draft.me ? 1 : 0)] ?? 0 })),
    },
    sizes: byPart,
    problem: null,
  };
}

/** The same amounts typed the other way. Equal parts start empty: the fields show what each would be. */
export function switchShareBy(
  amount: MinorUnits,
  currency: CurrencyCode,
  draft: ShareDraft,
  to: ShareBy,
): ShareDraft {
  if (to === draft.by) return draft;
  if (to === 'equal' || draft.by === 'equal') return { ...draft, by: to, texts: {} };
  const typed = Object.entries(draft.texts).map(([id, text]) => ({
    id,
    text,
    categoryId: null,
    note: '',
  }));
  return {
    ...draft,
    by: to,
    texts: Object.fromEntries(
      switchSplitBy({ amount, currency }, typed, to).map((p) => [p.id, p.text]),
    ),
  };
}

const equally = (me: boolean, people: readonly Id[]): ShareDraft => ({
  me,
  people: [...new Set(people)],
  by: 'equal',
  texts: {},
});

/** The sheet as it would be typed for a split. The first part is left empty: it takes the rest. */
export function draftOf(split: ShareSplit): ShareDraft {
  const people = split.others.map((o) => o.person);
  const weights = [...(split.mine > 0 ? [split.mine] : []), ...split.others.map((o) => o.weight)];
  if (weights.every((w) => w === weights[0])) return equally(split.mine > 0, people);
  const total = weights.reduce((sum, w) => sum + w, 0);
  const parts = [...(split.mine > 0 ? [ME] : []), ...people];
  return {
    me: split.mine > 0,
    people,
    by: 'percent',
    texts: Object.fromEntries(
      parts
        .slice(1)
        .map((p, i) => [p, String(Math.round((weights[i + 1]! * 10_000) / total) / 100)]),
    ),
  };
}

/** What a shared purchase says now, to change it. */
function draftOfPurchase(purchase: SharedPurchase): ShareDraft {
  const split = splitOf(purchase);
  if (split) return draftOf(split);
  const { whole, mine, others } = purchase;
  const sums = new Map<Id, MinorUnits>();
  for (const o of others) sums.set(o.person, (sums.get(o.person) ?? 0) + Math.abs(o.part.amount));
  const typed = [...sums];
  return {
    me: mine.length > 0,
    people: typed.map(([person]) => person),
    by: 'amount',
    texts: Object.fromEntries(
      (mine.length > 0 ? typed : typed.slice(1)).map(([person, amount]) => [
        person,
        amountText(amount, whole.currency),
      ]),
    ),
  };
}

/**
 * How the sheet opens: as the purchase is divided now, as it always is there,
 * as it was the last time there or anywhere, or equally with the only person
 * there is.
 */
export function startDraft(txn: Transaction, lookups: Lookups, sharing: Sharing): ShareDraft {
  const { purchases, people } = lookups.shared;
  const now = purchases.get(txn.id);
  if (now) return draftOfPurchase(now);
  const person = personOn(txn);
  if (person) return equally(false, [person]);
  const known = (split: ShareSplit) => split.others.every((o) => people.has(o.person));
  const chosen =
    sharing.waiting.find((w) => w.transactionId === txn.id)?.split ??
    ruleFor(txn, sharing.rules)?.split;
  if (chosen && known(chosen)) return draftOf(chosen);
  // Newest first, like the transactions they come from.
  const before = [...purchases.values()];
  const key = shopKey(txn.name);
  const last = before.find((p) => shopKey(p.whole.name) === key) ?? before[0];
  if (last) {
    const split = splitOf(last);
    return split
      ? draftOf(split)
      : equally(
          last.mine.length > 0,
          last.others.map((o) => o.person),
        );
  }
  return equally(true, people.size === 1 ? [...people.keys()] : []);
}
