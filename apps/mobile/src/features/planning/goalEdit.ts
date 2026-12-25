import {
  classifyAccountType,
  COLOR_SLOTS,
  parseDateWithFormat,
  parseMoneyInput,
  type Account,
  type AccountType,
  type ColorSlot,
  type CurrencyCode,
  type Goal,
  type GoalSaveRequest,
  type Id,
} from '@manaclaude/shared';
import { signedAmountText } from '../accounts/accountEdit';

/**
 * Making, changing and deleting a goal in Planning. The form keeps text as
 * typed; `checkGoal` turns it into the body of PUT /v1/goals/:id, or says
 * what to fix. Amounts are minor units, as everywhere.
 */

export type GoalKind = Goal['kind'];

export const KIND_LABEL: Record<GoalKind, string> = {
  savings: 'Savings',
  purchase: 'A purchase',
  debt_payoff: 'Pay off debt',
  retirement: 'Retirement',
};

export const KINDS: readonly GoalKind[] = ['savings', 'purchase', 'debt_payoff', 'retirement'];

export const NAME_MAX = 80;

export interface GoalDraft {
  name: string;
  kind: GoalKind;
  /** The target as typed. */
  target: string;
  currency: CurrencyCode;
  /** "YYYY-MM-DD", or empty for no date. */
  targetDate: string;
  /** Accounts whose balances count; empty means the amount below is used. */
  accountIds: Id[];
  /** Progress so far as typed, used when no account counts. */
  progress: string;
  color: ColorSlot;
}

/** A colour no other goal uses yet, else the next one round. */
export function pickColor(goals: readonly Pick<Goal, 'color'>[]): ColorSlot {
  const used = new Set(goals.map((g) => g.color));
  return COLOR_SLOTS.find((c) => !used.has(c)) ?? COLOR_SLOTS[goals.length % COLOR_SLOTS.length]!;
}

export function newGoalDraft(
  currency: CurrencyCode,
  goals: readonly Pick<Goal, 'color'>[],
): GoalDraft {
  return {
    name: '',
    kind: 'savings',
    target: '',
    currency,
    targetDate: '',
    accountIds: [],
    progress: '',
    color: pickColor(goals),
  };
}

export function draftFromGoal(goal: Goal): GoalDraft {
  return {
    name: goal.name,
    kind: goal.kind,
    target: signedAmountText(goal.targetAmount, goal.currency),
    currency: goal.currency,
    targetDate: goal.targetDate ?? '',
    accountIds: [...goal.accountIds],
    progress:
      goal.accountIds.length === 0 && goal.manualProgress !== null
        ? signedAmountText(goal.manualProgress, goal.currency)
        : '',
    color: goal.color,
  };
}

export type GoalField = 'name' | 'target' | 'targetDate' | 'progress';

export interface GoalCheck {
  /** Null while something has to be fixed. */
  body: GoalSaveRequest | null;
  problems: Partial<Record<GoalField, string>>;
}

export function checkGoal(draft: GoalDraft): GoalCheck {
  const problems: GoalCheck['problems'] = {};
  const name = draft.name.trim();
  if (!name) problems.name = 'Give the goal a name.';
  else if (name.length > NAME_MAX) problems.name = `At most ${NAME_MAX} characters.`;

  const target = parseMoneyInput(draft.target, draft.currency);
  if (draft.target.trim() === '') problems.target = 'Enter the amount you are aiming for.';
  else if (target === null) problems.target = 'Enter a plain amount, for example 15000.';
  else if (target <= 0) problems.target = 'The target has to be more than 0.';

  const date = draft.targetDate.trim();
  if (date !== '' && !parseDateWithFormat(date, 'YYYY-MM-DD'))
    problems.targetDate = 'Pick a date, or leave it empty.';

  let manual: number | null = null;
  if (draft.accountIds.length === 0) {
    const typed = draft.progress.trim();
    if (typed === '') manual = 0;
    else {
      manual = parseMoneyInput(typed, draft.currency);
      if (manual === null) problems.progress = 'Enter a plain amount, or leave it empty for 0.';
      else if (manual < 0) problems.progress = 'Progress cannot be below 0.';
    }
  }

  if (Object.keys(problems).length > 0 || target === null) return { body: null, problems };
  return {
    body: {
      name,
      kind: draft.kind,
      targetAmount: target,
      currency: draft.currency,
      targetDate: date === '' ? null : date,
      accountIds: [...new Set(draft.accountIds)],
      manualProgress: draft.accountIds.length === 0 ? manual : null,
      color: draft.color,
    },
    problems,
  };
}

/** Worth something, but nothing is saved up in them. */
const THINGS: ReadonlySet<AccountType> = new Set(['property', 'vehicle']);

/**
 * Accounts a goal can count: everything not hidden, assets first, then debts,
 * by name. For one kind of goal, only those that make sense: debts to pay off,
 * or accounts money is saved in. The ones already picked always stay.
 */
export function goalAccounts(
  accounts: readonly Account[],
  kind?: GoalKind,
  picked: readonly Id[] = [],
): Account[] {
  const debt = (a: Account) => classifyAccountType(a.type) === 'liability';
  const fits = (a: Account) =>
    kind === undefined ||
    picked.includes(a.id) ||
    (kind === 'debt_payoff' ? debt(a) : !debt(a) && !THINGS.has(a.type));
  return accounts
    .filter((a) => !a.hidden && fits(a))
    .sort((a, b) => Number(debt(a)) - Number(debt(b)) || a.name.localeCompare(b.name));
}

/** A new id for a goal made on this phone: "goal_" and 24 random letters and digits. */
export function newGoalId(random: () => number = Math.random): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'goal_';
  for (let i = 0; i < 24; i += 1) id += letters[Math.floor(random() * letters.length)];
  return id;
}

/** The goal as it will be shown once saved. */
export function goalFrom(id: Id, body: GoalSaveRequest): Goal {
  return { id, ...body };
}
