import {
  allocate,
  formatMoney,
  minorDigits,
  parseMoneyInput,
  personLine,
  personOn,
  validateSplit,
  type CurrencyCode,
  type Id,
  type MinorUnits,
  type OthersParts,
  type SplitLineInput,
  type Transaction,
} from '@manaclaude/shared';

/**
 * Splitting a transaction by hand. Each part gets an amount or a percentage.
 * Parts left empty share what is left evenly, so two empty parts are halves,
 * three are thirds, and with one amount typed the last part is the rest. The
 * parts always add up to the transaction exactly.
 */

export type SplitBy = 'amount' | 'percent';

export interface HandPart {
  id: string;
  categoryId: Id | null;
  /** Someone else pays for this part, so it has no category of yours. */
  person?: Id | null;
  /** What was typed: an amount or a percentage. Empty takes a share of what is left. */
  text: string;
  note: string;
}

export interface HandSplit {
  /** Size of each part, without a sign; null while it can't be worked out. */
  sizes: (MinorUnits | null)[];
  /** The lines to send; null while something is wrong. */
  lines: SplitLineInput[] | null;
  /** What has to change first, in plain words. */
  problem: string | null;
}

export const PARTS_MAX = 20;

/** Why this transaction can't be split, or null when it can. */
export function whyNoSplit(txn: Transaction): string | null {
  // Two parts of one unit each are the least a split can have.
  if (Math.abs(txn.amount) < 2) return 'This amount is too small to split.';
  if (personOn(txn)) return "All of it is on someone's account. Take it off to split it.";
  const half = Math.trunc(txn.amount / 2);
  const check = validateSplit(txn, [
    { amount: half, categoryId: null },
    { amount: txn.amount - half, categoryId: null },
  ]);
  return check.ok ? null : check.error;
}

/** Percentages are counted in hundredths of a percent, so 33.33 is exact. */
const WHOLE = 100_00;

function parsePercent(text: string): number | null {
  const cleaned = text.replace(/[\s%]/g, '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

const percentText = (hundredths: number) => `${hundredths / 100}%`;

export interface ResolvedParts {
  /** Size of each part, without a sign; null while it can't be worked out. */
  sizes: (MinorUnits | null)[];
  /** How the whole is divided, in minor units or hundredths of a percent. Null while something is wrong. */
  weights: number[] | null;
  problem: string | null;
}

/** Divides an amount by what was typed for each part. The empty ones share what is left. */
export function resolveParts(
  total: MinorUnits,
  currency: CurrencyCode,
  texts: readonly string[],
  by: SplitBy,
  nameOf: (index: number) => string = (i) => `Part ${i + 1}`,
): ResolvedParts {
  const money = (n: number) => formatMoney(n, currency);
  const typed = texts.map((text) =>
    text.trim() === ''
      ? null
      : by === 'amount'
        ? parseMoneyInput(text, currency)
        : parsePercent(text),
  );
  const empty = texts.map((text) => text.trim() === '');
  const stop = (problem: string, sizes = texts.map((): number | null => null)): ResolvedParts => ({
    sizes,
    weights: null,
    problem,
  });

  const known = by === 'amount' ? typed : typed.map(() => null);
  for (const [i, value] of typed.entries()) {
    if (empty[i]) continue;
    if (value === null || value <= 0)
      return stop(
        by === 'amount'
          ? `${nameOf(i)} needs an amount with at most ${minorDigits(currency)} decimals.`
          : `${nameOf(i)} needs a percentage above 0, such as 25 or 33.33.`,
        known,
      );
  }
  const whole = by === 'amount' ? total : WHOLE;
  const used = typed.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  const left = whole - used;
  const open = empty.filter(Boolean).length;
  const show = by === 'amount' ? money : percentText;
  if (left < 0)
    return stop(
      by === 'amount'
        ? `The parts come to ${money(-left)} more than the ${money(total)} paid.`
        : `The parts come to ${percentText(used)}. Take off ${percentText(-left)}.`,
      known,
    );
  if (open === 0 && left > 0)
    return stop(
      `${show(left)} is left over. Add it to a part, or empty one part to give it the rest.`,
      known,
    );
  if (open > 0 && left === 0)
    return stop(
      `Nothing is left for the empty part${open === 1 ? '' : 's'}. Lower another part, or take the empty one out.`,
      known,
    );

  // The empty parts share what is left; one unit more or less evens out the rounding.
  const shares = open > 0 ? allocate(left, new Array<number>(open).fill(1)) : [];
  let next = 0;
  const weights = typed.map((v, i) => (empty[i] ? (shares[next++] ?? 0) : (v ?? 0)));
  const sizes = by === 'amount' ? weights : allocate(total, weights);
  const small = sizes.findIndex((s) => s === 0);
  if (small >= 0)
    return stop(`${nameOf(small)} comes to nothing. Take it out or give it more.`, sizes);
  return { sizes, weights, problem: null };
}

const NOBODY: OthersParts = { nameOf: () => 'Someone', othersCategoryId: null };

export function resolveHandSplit(
  txn: Transaction,
  parts: readonly HandPart[],
  by: SplitBy,
  /** For parts that are someone else's. */
  people: OthersParts = NOBODY,
): HandSplit {
  const { sizes, weights, problem } = resolveParts(
    Math.abs(txn.amount),
    txn.currency,
    parts.map((p) => p.text),
    by,
  );
  if (!weights) return { sizes, lines: null, problem };
  const sign = Math.sign(txn.amount);
  const lines = parts.map((p, i): SplitLineInput => {
    const amount = (sizes[i] ?? 0) * sign;
    const note = p.note.trim();
    return {
      ...(p.person
        ? personLine(txn, p.person, amount, people)
        : { amount, categoryId: p.categoryId }),
      ...(note ? { notes: note } : {}),
    };
  });
  const check = validateSplit(txn, lines);
  return check.ok ? { sizes, lines, problem: null } : { sizes, lines: null, problem: check.error };
}

/** The same parts typed the other way: $25.00 of $100.00 becomes 25%, and back. Empty parts stay empty. */
export function switchSplitBy(
  txn: Pick<Transaction, 'amount' | 'currency'>,
  parts: readonly HandPart[],
  to: SplitBy,
): HandPart[] {
  const total = Math.abs(txn.amount);
  return parts.map((p) => {
    if (p.text.trim() === '') return p;
    if (to === 'percent') {
      const size = parseMoneyInput(p.text, txn.currency);
      if (size === null || size <= 0) return { ...p, text: '' };
      return { ...p, text: String(Math.round((size / total) * WHOLE) / 100) };
    }
    const share = parsePercent(p.text);
    if (share === null) return { ...p, text: '' };
    const digits = minorDigits(txn.currency);
    return { ...p, text: (Math.round((total * share) / WHOLE) / 10 ** digits).toFixed(digits) };
  });
}
