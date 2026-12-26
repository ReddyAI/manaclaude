import { z } from 'zod';
import {
  AI_PROVIDERS,
  ASK_ABOUT,
  BILLED_BY,
  FILTER_FLAGS,
  FILTER_PERIODS,
  SETTINGS_LIMITS,
  THINKING_LEVELS,
} from '@manaclaude/shared';

/**
 * Settings the app keeps for itself and shares between your devices: saved
 * views, Home's cards, planned costs, what you noted about a bill or a card,
 * what is always shared with other people. No job on the Worker acts on them.
 * They are checked for shape and size only, because all settings live in one
 * stored value that every device downloads.
 */
const amount = z.number().int().refine(Number.isSafeInteger, 'Must be whole minor units.');
const positive = amount.min(0);
const id = z.string().min(1).max(200);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM.');
const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code.');
const ids = z.array(id).max(200);
const percent = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'Use a percentage such as 24.99.');

const byItem = <K extends z.ZodString, V extends z.ZodTypeAny>(key: K, value: V) =>
  z
    .record(key, value)
    .refine((r) => Object.keys(r).length <= SETTINGS_LIMITS.perItem, 'Too many entries.');

const filter = z
  .object({
    text: z.string().max(200),
    period: z.enum(FILTER_PERIODS).nullable(),
    from: isoDate.nullable(),
    to: isoDate.nullable(),
    accountIds: ids,
    categoryIds: ids,
    tagIds: ids,
    names: ids,
    kinds: z
      .array(
        z.enum(['regular', 'transfer', 'card_payment', 'loan_payment', 'investment_contribution']),
      )
      .max(5),
    direction: z.enum(['out', 'in']).nullable(),
    min: positive.nullable(),
    max: positive.nullable(),
    currency,
    flags: z.array(z.enum(FILTER_FLAGS)).max(FILTER_FLAGS.length),
  })
  .partial()
  .strict();

const name = z.string().trim().min(1).max(100);

const weight = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER);
const shareSplit = z
  .object({
    mine: weight,
    others: z
      .array(z.object({ person: id, weight }).strict())
      .min(1)
      .max(SETTINGS_LIMITS.sharingPeople),
  })
  .strict();

/** A model's id goes to its service as it is, so only what ids are made of gets in. */
const modelId = z
  .string()
  .max(200)
  .regex(/^[\w@][\w@./:+-]*$/, 'Use the model id as its service writes it.');

export const aiChoice = z
  .object({ model: modelId, thinking: z.enum(THINKING_LEVELS) })
  .partial()
  .strict();

/** The one setting here that a job on the Worker does read (ai/provider.ts). */
export const aiChoices = z.partialRecord(z.enum(AI_PROVIDERS), aiChoice);

export const personalSettings = {
  savedViews: z.array(z.object({ id, name, filter }).strict()).max(SETTINGS_LIMITS.savedViews),
  homeCards: z.object({ order: ids, hidden: ids }).strict(),
  dismissedInsights: z.array(id).max(SETTINGS_LIMITS.dismissedInsights),
  lowBalances: byItem(id, positive),
  plannedCosts: z
    .array(
      z
        .object({
          id,
          name,
          amount: amount.min(1),
          currency,
          date: isoDate,
          paid: z.boolean().optional(),
        })
        .strict(),
    )
    .max(SETTINGS_LIMITS.plannedCosts),
  plannedIncome: byItem(month, z.object({ amount: positive, currency }).strict()),
  billingNotes: byItem(
    id,
    z
      .object({
        billedBy: z.enum(BILLED_BY),
        link: z
          .string()
          .max(500)
          .regex(/^https?:\/\/\S+$/i, 'Use a web address.'),
        note: z.string().max(1000),
        endsOn: isoDate,
      })
      .partial()
      .strict(),
  ),
  debtTerms: byItem(
    id,
    z
      .object({
        dueDay: z.number().int().min(1).max(31),
        minimum: positive,
        interestRate: percent,
        paidInFull: z.boolean(),
        autopay: z.boolean(),
      })
      .partial()
      .strict(),
  ),
  cardRewards: byItem(
    id,
    z
      .object({
        rates: z
          .array(
            z.object({ categoryId: id, percent, yearlyLimit: amount.min(1).optional() }).strict(),
          )
          .max(SETTINGS_LIMITS.cardRates),
        rest: percent.optional(),
        since: isoDate,
      })
      .strict(),
  ),
  debtPlan: z
    .object({
      extra: z.object({ amount: positive, currency }).strict(),
      order: z.enum(['rate', 'balance']),
    })
    .strict(),
  giftCardsInNetWorth: z.boolean(),
  askAbout: z.enum(ASK_ABOUT),
  sharing: z
    .object({
      rules: z
        .array(
          z
            .object({
              id,
              on: z.enum(['shop', 'account']),
              match: id,
              split: shareSplit,
              since: isoDate,
            })
            .strict(),
        )
        .max(SETTINGS_LIMITS.sharingRules),
      waiting: z
        .array(z.object({ transactionId: id, split: shareSplit }).strict())
        .max(SETTINGS_LIMITS.sharingWaiting),
      paysAs: byItem(id, z.array(name).max(SETTINGS_LIMITS.sharingPeople)),
      leftAlone: z.array(id).max(SETTINGS_LIMITS.sharingLeftAlone),
    })
    .strict(),
};
