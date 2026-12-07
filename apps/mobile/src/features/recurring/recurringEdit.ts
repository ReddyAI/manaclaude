import {
  parseDateWithFormat,
  parseMoneyInput,
  type CurrencyCode,
  type Id,
  type RecurringCreateRequest,
  type RecurringFrequency,
  type RecurringItem,
} from '@manaclaude/shared';

/**
 * Adding a bill, subscription or income by hand (Recurring). The amount is
 * typed as a positive number; the kind gives its sign: bills and
 * subscriptions are money out, income is money in.
 */

export type HandKind = RecurringCreateRequest['kind'];

export const HAND_KINDS: readonly HandKind[] = ['subscription', 'bill', 'income'];

export const HAND_KIND_LABEL: Record<HandKind, string> = {
  subscription: 'Subscription',
  bill: 'Bill',
  income: 'Income',
};

export const FREQUENCIES: readonly RecurringFrequency[] = [
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'semiannual',
  'annual',
];

export const FREQUENCY_LABEL: Record<RecurringFrequency, string> = {
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  semiannual: 'Every 6 months',
  annual: 'Every year',
};

export const NAME_MAX = 80;

export interface RecurringDraft {
  name: string;
  kind: HandKind;
  /** Positive, as typed. */
  amount: string;
  currency: CurrencyCode;
  frequency: RecurringFrequency;
  /** "YYYY-MM-DD" or empty. */
  nextDueDate: string;
  accountId: Id | null;
  isVariable: boolean;
}

export function newRecurringDraft(currency: CurrencyCode): RecurringDraft {
  return {
    name: '',
    kind: 'subscription',
    amount: '',
    currency,
    frequency: 'monthly',
    nextDueDate: '',
    accountId: null,
    isVariable: false,
  };
}

export type RecurringField = 'name' | 'amount' | 'nextDueDate';

export function checkRecurring(
  id: Id,
  draft: RecurringDraft,
): { body: RecurringCreateRequest | null; problems: Partial<Record<RecurringField, string>> } {
  const problems: Partial<Record<RecurringField, string>> = {};
  const name = draft.name.trim();
  if (!name) problems.name = 'Give it a name, for example the company.';
  else if (name.length > NAME_MAX) problems.name = `At most ${NAME_MAX} characters.`;

  const amount = parseMoneyInput(draft.amount.replace(/^-/, ''), draft.currency);
  if (draft.amount.trim() === '') problems.amount = 'Enter how much it usually is.';
  else if (amount === null) problems.amount = 'Enter a plain amount, for example 15.99.';
  else if (amount <= 0) problems.amount = 'The amount has to be more than 0.';

  const due = draft.nextDueDate.trim();
  if (due !== '' && !parseDateWithFormat(due, 'YYYY-MM-DD'))
    problems.nextDueDate = 'Enter the date as YYYY-MM-DD, or leave it empty.';

  if (Object.keys(problems).length > 0 || amount === null) return { body: null, problems };
  return {
    body: {
      id,
      name,
      kind: draft.kind,
      frequency: draft.frequency,
      expectedAmount: draft.kind === 'income' ? amount : -amount,
      currency: draft.currency,
      accountId: draft.accountId,
      categoryId: null,
      nextDueDate: due === '' ? null : due,
      isVariable: draft.isVariable,
    },
    problems,
  };
}

/** The item as the Worker stores one made by hand (for the phone's own copy). */
export function itemFrom(body: RecurringCreateRequest): RecurringItem {
  return {
    ...body,
    merchantId: null,
    lastDate: null,
    status: 'active',
    decision: null,
    priceHistory: [],
    detectedBy: 'user',
    aiConfidence: null,
  };
}

/** A new id for one made on this phone: "rec_user_" and 20 random letters and digits. */
export function newRecurringId(random: () => number = Math.random): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'rec_user_';
  for (let i = 0; i < 20; i += 1) id += letters[Math.floor(random() * letters.length)];
  return id;
}
