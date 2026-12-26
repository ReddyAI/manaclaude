import { z } from 'zod';
import {
  formatMoney,
  freeColor,
  PERSON_TAG_PREFIX,
  personOn,
  SETTINGS_LIMITS,
  smallestWeights,
  type CurrencyCode,
  type ShareSplit,
  type SplitLineInput,
  type Tag,
  type Transaction,
} from '@manaclaude/shared';
import { addCashTransaction } from '../services/cash';
import { cashRequestKey } from '../services/cash-requests';
import { editTransaction, type TransactionPatch } from '../services/edits';
import { linkManually } from '../services/links';
import { expectMoneyBack, releaseCredit, answerCredit } from '../services/money-back';
import {
  addTheirPurchase,
  alwaysShare,
  putOnAccount,
  settleInCash,
  sharePurchase,
  undoShareOrSplit,
  wholeOf,
} from '../services/sharing';
import { splitTransaction } from '../services/splits';
import { saveTag } from '../services/tags';
import { getTransaction } from '../services/transactions';
import { badRequest, notFound } from '../util/errors';
import { newId } from '../util/ids';
import { ADD, amount, CHANGE, currencyCode, minorUnits, said, tool, ymd } from './answers';
import { moneyBackFor, openNames, type Names } from './names';

/**
 * Changes to transactions, and to costs shared with other people. Each call
 * changes one thing, as one tap in the app would, so that an assistant shows
 * you what it is about to do each time. None of them deletes a transaction or
 * a person: that stays in the app.
 */

const transactionId = z
  .string()
  .min(1)
  .max(100)
  .describe('Id of the transaction, from search_transactions');
const retryKey = cashRequestKey.describe(
  'Any text that is new for each entry, such as "dinner-sam-0412". Send the same one again on a retry, so nothing is saved twice',
);
const theDay = ymd.describe("The user's own date for it, as YYYY-MM-DD");

async function found(db: D1Database, id: string): Promise<Transaction> {
  const txn = await getTransaction(db, id);
  if (!txn) throw notFound('Transaction not found. Look it up with search_transactions.');
  return txn;
}

/** Shows a cash entry. The first one in a currency makes its wallet, which older names don't have. */
const shown = async (db: D1Database, names: Names, entry: Transaction) =>
  (names.knows(entry.accountId) ? names : await openNames(db)).transaction(entry);

interface Part {
  person: Tag;
  percent?: number;
  amount?: number;
}

/** Who pays how much, as the app keeps it. What the others leave is yours. */
function splitFrom(
  parts: readonly Part[],
  whole: { amount: number; currency: CurrencyCode },
  userPays: boolean,
): ShareSplit {
  const seen = new Set<string>();
  for (const { person } of parts) {
    if (seen.has(person.id)) throw badRequest(`${person.name} is in the list twice.`);
    seen.add(person.id);
  }
  const by = (p: Part) =>
    p.percent !== undefined && p.amount !== undefined
      ? 'both'
      : p.percent !== undefined
        ? 'percent'
        : p.amount !== undefined
          ? 'amount'
          : 'equal';
  const how = by(parts[0]!);
  if (how === 'both' || parts.some((p) => by(p) !== how))
    throw badRequest(
      'Give everyone a percent, or everyone an amount, or nobody either for equal parts.',
    );
  const people = parts.map((p) => p.person.id);
  if (how === 'equal')
    return { mine: userPays ? 1 : 0, others: people.map((person) => ({ person, weight: 1 })) };

  // Percentages to two decimals, or the amounts themselves.
  const total = how === 'percent' ? 10_000 : Math.abs(whole.amount);
  const theirs = parts.map((p) => (how === 'percent' ? Math.round(p.percent! * 100) : p.amount!));
  const sum = theirs.reduce((a, b) => a + b, 0);
  const text = (value: number) =>
    how === 'percent' ? `${value / 100}%` : formatMoney(value, whole.currency);
  if (sum > total)
    throw badRequest(`Their parts come to ${text(sum)}, and the whole is ${text(total)}.`);
  // Three times 33.33% is the whole of it.
  const rounding = how === 'percent' ? parts.length : 0;
  if (!userPays && total - sum > rounding)
    throw badRequest(
      `Their parts leave ${text(total - sum)} over. Leave out userPays if that is the user's own part.`,
    );
  const [mine = 0, ...weights] = smallestWeights([userPays ? total - sum : 0, ...theirs]);
  return { mine, others: people.map((person, i) => ({ person, weight: weights[i] ?? 0 })) };
}

/** The parts of a split transaction, as the tools show them. */
const partsOf = (parts: readonly Transaction[], names: Names) =>
  parts.map((p) => ({
    id: p.id,
    amount: amount(p.amount, p.currency),
    name: p.name,
    category: names.of(p.categoryId),
    person: names.of(personOn(p)),
  }));

/** The lines of a split, with the sign of the whole. One part without an amount takes the rest. */
function splitLines(
  whole: Transaction,
  parts: readonly { amount?: number; category: string; name?: string; note?: string }[],
  names: Names,
): SplitLineInput[] {
  const open = parts.filter((p) => p.amount === undefined).length;
  if (open > 1) throw badRequest('Only one part can go without an amount: it takes the rest.');
  const total = Math.abs(whole.amount);
  const given = parts.reduce((sum, p) => sum + (p.amount ?? 0), 0);
  const money = (value: number) => formatMoney(value, whole.currency);
  if (open === 1 ? given >= total : given !== total)
    throw badRequest(
      `The parts come to ${money(given)}, and the whole is ${money(total)}.${open === 1 ? ' Nothing is left for the part without an amount.' : ''}`,
    );
  const sign = Math.sign(whole.amount);
  return parts.map((p) => ({
    amount: sign * (p.amount ?? total - given),
    categoryId: names.category(p.category).id,
    ...(p.name ? { name: p.name } : {}),
    ...(p.note ? { notes: p.note } : {}),
  }));
}

export const transactionTools = [
  tool(
    'categorize_transaction',
    {
      title: 'Set a transaction category',
      description:
        "Set the category of one transaction. Counts as the user's own edit and teaches the categorizer, so other purchases at the same shop follow.",
      inputSchema: { transactionId, categoryId: said('The category') },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const names = await openNames(db);
      const category = names.category(args.categoryId);
      const saved = await editTransaction(db, args.transactionId, { categoryId: category.id });
      return { transactionId: saved.id, categoryId: saved.categoryId, category: category.name };
    },
  ),

  tool(
    'edit_transaction',
    {
      title: 'Change a transaction',
      description:
        "Change one transaction: only what is given changes, and it counts as the user's own edit, so no bank sync or rule changes it back. For tags use tag_transaction, and to divide it use split_transaction or share_purchase.",
      inputSchema: {
        transactionId,
        name: z.string().trim().min(1).max(200).optional(),
        category: said('The category').optional(),
        note: z.string().trim().max(2000).optional().describe('An empty text removes the note'),
        date: theDay.optional(),
        kind: z
          .enum(['regular', 'transfer', 'card_payment', 'loan_payment', 'investment_contribution'])
          .optional()
          .describe(
            'regular counts as spending or income. The others are money moved between accounts of the user, or put into a loan or an investment, and count as neither',
          ),
        reviewed: z.boolean().optional(),
        leaveOutOfReports: z.boolean().optional(),
        amount: z
          .number()
          .int()
          .optional()
          .describe(
            'Minor units; negative for spending. Only for cash entered by hand: a bank gives its own amounts',
          ),
      },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const [txn, names] = await Promise.all([found(db, args.transactionId), openNames(db)]);
      const person = personOn(txn);
      if (person && args.kind !== undefined)
        throw badRequest(
          `This is on ${names.of(person)}'s account. Take it off with undo_split first.`,
        );
      if (args.amount !== undefined && txn.source !== 'manual')
        throw badRequest('This amount came from the bank. Only cash entered by hand can change.');
      const patch: TransactionPatch = {
        ...(args.name === undefined ? {} : { name: args.name }),
        ...(args.category === undefined ? {} : { categoryId: names.category(args.category).id }),
        ...(args.note === undefined ? {} : { notes: args.note || null }),
        ...(args.date === undefined ? {} : { date: args.date }),
        ...(args.kind === undefined ? {} : { kind: args.kind }),
        ...(args.reviewed === undefined ? {} : { reviewed: args.reviewed }),
        ...(args.leaveOutOfReports === undefined ? {} : { excluded: args.leaveOutOfReports }),
        ...(args.amount === undefined ? {} : { amount: args.amount }),
      };
      if (Object.keys(patch).length === 0) throw badRequest('Say what to change.');
      const saved = await editTransaction(db, txn.id, patch);
      return { transaction: names.transaction(saved) };
    },
  ),

  tool(
    'add_cash_transaction',
    {
      title: 'Add a cash transaction',
      description:
        'Record cash spending (negative amount in minor units, e.g. -1250 for 12.50) in the default cash account for that currency.',
      inputSchema: {
        idempotencyKey: retryKey.optional(),
        amount: z.number().int().describe('Minor units; negative for spending'),
        currency: currencyCode.optional(),
        name: z.string().max(200).optional(),
        categoryId: said('The category').optional(),
        date: ymd
          .optional()
          .describe(
            "The user's own date for it, as YYYY-MM-DD. Without one it is today in UTC, which can be tomorrow for the user",
          ),
      },
      annotations: ADD,
    },
    async (args, { db, currencyOf }) => {
      if (args.amount === 0) throw badRequest('Amount cannot be zero.');
      const names = args.categoryId ? await openNames(db) : null;
      const category = names?.category(args.categoryId!);
      const t = await addCashTransaction(db, {
        ...args,
        currency: currencyOf(args.currency),
        categoryId: category?.id,
      });
      return {
        transactionId: t.id,
        accountId: t.accountId,
        amount: amount(t.amount, t.currency),
        date: t.date,
        category: category?.name ?? null,
      };
    },
  ),

  tool(
    'tag_transaction',
    {
      title: 'Tag a transaction',
      description:
        'Put a tag on one transaction, or take it off. People costs are shared with are no tags: use share_purchase or record_payback for them.',
      inputSchema: {
        transactionId,
        tag: said('The tag'),
        remove: z.boolean().optional().describe('True takes the tag off'),
        create: z
          .boolean()
          .optional()
          .describe('True makes the tag when there is none by this name'),
      },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const [txn, names] = await Promise.all([found(db, args.transactionId), openNames(db)]);
      const same = (t: Tag) => t.name.trim().toLowerCase() === args.tag.toLowerCase();
      if (names.people.some(same))
        throw badRequest(
          `${args.tag} is someone costs are shared with. Use share_purchase or record_payback.`,
        );
      const isNew =
        args.create === true &&
        args.remove !== true &&
        !names.tags.some((t) => same(t) || t.id === args.tag);
      const tag = isNew
        ? (
            await saveTag(db, {
              id: newId('tag'),
              name: args.tag.slice(0, 40),
              color: freeColor(names.tags),
            })
          ).tag
        : names.tag(args.tag);
      const tagIds = args.remove
        ? txn.tagIds.filter((id) => id !== tag.id)
        : txn.tagIds.includes(tag.id)
          ? txn.tagIds
          : [...txn.tagIds, tag.id];
      await editTransaction(db, txn.id, { tagIds });
      return { transactionId: txn.id, tag: tag.name, tagIds, created: isNew };
    },
  ),

  tool(
    'link_transfer',
    {
      title: 'Link two transactions as a transfer',
      description:
        "Link money out of one of the user's accounts with money into another, so the pair is left out of spending and income.",
      inputSchema: { transactionId, otherTransactionId: transactionId },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const link = await linkManually(db, args.transactionId, args.otherTransactionId);
      return { linkId: link.id, kind: link.kind, impliedRate: link.impliedRate };
    },
  ),

  tool(
    'link_money_back',
    {
      title: 'Say what money that came in is for',
      description:
        "Tie a refund or a card offer's credit to the purchase it came back for, so that the purchase counts for what it really cost. Or say that it is cash back taken out of a card, or for no purchase. Use undo to take back what was said or found.",
      inputSchema: {
        creditId: transactionId.describe('Id of the entry the money came in with'),
        purchaseId: transactionId.optional().describe('Id of the purchase it is for'),
        otherwise: z.enum(['cash_back', 'no_purchase', 'undo']).optional(),
      },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      if (Boolean(args.purchaseId) === Boolean(args.otherwise))
        throw badRequest('Give either purchaseId or otherwise.');
      const credit = (await wholeOf(db, args.creditId)).whole;
      if (args.otherwise === 'undo') await releaseCredit(db, credit.id);
      else
        await answerCredit(
          db,
          credit.id,
          args.purchaseId
            ? { purchaseId: args.purchaseId }
            : { as: args.otherwise === 'cash_back' ? 'cash_back' : 'none' },
        );
      const txns = [
        credit,
        ...(args.purchaseId ? [(await wholeOf(db, args.purchaseId)).whole] : []),
      ];
      const moneyBack = await moneyBackFor(db, txns);
      const known = await openNames(db);
      const [entry, purchase] = txns.map((t) => known.transaction(t, moneyBack(t)));
      return { credit: entry, ...(purchase ? { purchase } : {}) };
    },
  ),

  tool(
    'expect_money_back',
    {
      title: 'Expect money back for a purchase',
      description:
        "Note that money will come back for a purchase, such as a clipped card offer or a promised refund. It lowers nothing until it arrives; the app ties the credit to the purchase then, and tells the user when it isn't there after 30 days.",
      inputSchema: {
        purchaseId: transactionId.describe('Id of the purchase'),
        amount: minorUnits.describe('Minor units, without a sign'),
        kind: z.enum(['offer', 'refund']).optional(),
      },
      annotations: ADD,
    },
    async (args, { db }) => {
      await expectMoneyBack(db, args.purchaseId, { amount: args.amount, kind: args.kind });
      const { whole } = await wholeOf(db, args.purchaseId);
      const moneyBack = await moneyBackFor(db, [whole]);
      return { purchase: (await openNames(db)).transaction(whole, moneyBack(whole)) };
    },
  ),

  tool(
    'split_transaction',
    {
      title: 'Split a transaction by category',
      description:
        "Divide one of the user's own transactions into parts with a category each, such as groceries and a gift from one shop. To divide a cost with other people use share_purchase.",
      inputSchema: {
        transactionId,
        parts: z
          .array(
            z.object({
              amount: minorUnits
                .optional()
                .describe(
                  'Minor units, without a sign. One part may go without: it takes the rest',
                ),
              category: said('The category of this part'),
              name: z.string().trim().min(1).max(200).optional(),
              note: z.string().trim().max(2000).optional(),
            }),
          )
          .min(2)
          .max(20)
          .describe('Together they are the whole amount'),
      },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const [{ whole, parts }, names] = await Promise.all([
        wholeOf(db, args.transactionId),
        openNames(db),
      ]);
      if (whole.isSplitParent)
        throw badRequest(
          `This one is split already: ${partsOf(parts, names)
            .map((p) => `${p.amount.formatted} ${p.person ?? p.category ?? 'without a category'}`)
            .join(', ')}. Use undo_split first to divide it another way.`,
        );
      const made = await splitTransaction(db, {
        parentTransactionId: whole.id,
        lines: splitLines(whole, args.parts, names),
        idempotencyKey: `split_${whole.id}`,
      });
      return {
        transaction: names.transaction(made.parent),
        parts: partsOf(made.children, names),
      };
    },
  ),

  tool(
    'undo_split',
    {
      title: 'Undo a split or a shared cost',
      description:
        "Put a split or shared purchase back together, so all of it is the user's own again. Also takes a payment or a purchase off someone's account. The id can be that of the whole or of any part.",
      inputSchema: { transactionId },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const back = await undoShareOrSplit(db, args.transactionId);
      return { transaction: (await openNames(db)).transaction(back) };
    },
  ),

  // ---- Costs shared with other people ----------------------------------------

  tool(
    'add_person',
    {
      title: 'Add someone to share costs with',
      description:
        'Add a person, such as a roommate, before the first cost is shared with them. Ask for a last name or an initial when two people have the same first name.',
      inputSchema: { name: z.string().trim().min(1).max(40) },
      annotations: ADD,
    },
    async (args, { db }) => {
      const names = await openNames(db);
      const same = (t: Tag) => t.name.trim().toLowerCase() === args.name.toLowerCase();
      const known = names.people.find(same);
      if (known) return { person: known.name, id: known.id, created: false };
      if (names.tags.some(same))
        throw badRequest(
          `"${args.name}" is already the name of a tag. Add a last name or an initial.`,
        );
      const { tag } = await saveTag(db, {
        id: `${PERSON_TAG_PREFIX}${crypto.randomUUID().replace(/-/g, '')}`,
        name: args.name,
        color: freeColor([...names.people, ...names.tags]),
      });
      return { person: tag.name, id: tag.id, created: true };
    },
  ),

  tool(
    'share_purchase',
    {
      title: 'Share a purchase with others',
      description:
        "Divide something the user paid for with other people, such as roommates. The user's own part stays spending in its category; the others' parts are what they owe the user, and count as no spending. On a purchase that is shared already it changes who pays what. Someone new has to be added with add_person first. Paid by someone else? Use add_their_purchase.",
      inputSchema: {
        transactionId,
        with: z
          .array(
            z.object({
              person: said('The person'),
              percent: z.number().positive().max(100).optional().describe('Their part in percent'),
              amount: minorUnits.optional().describe('Their part in minor units, without a sign'),
            }),
          )
          .min(1)
          .max(SETTINGS_LIMITS.sharingPeople)
          .describe(
            "Everyone else who pays for it. Give all of them a percent, or all an amount, or none of them either for equal parts. What is left is the user's own part",
          ),
        userPays: z
          .boolean()
          .optional()
          .describe(
            "False when none of it is the user's own, such as something bought for a roommate. True when left out",
          ),
        always: z
          .boolean()
          .optional()
          .describe(
            'True also divides every later purchase at this shop the same way, by itself. False stops that. Leave it out unless the user asked',
          ),
      },
      annotations: CHANGE,
    },
    async (args, { db }) => {
      const [{ whole }, names] = await Promise.all([
        wholeOf(db, args.transactionId),
        openNames(db),
      ]);
      const others = args.with.map((w) => ({ ...w, person: names.person(w.person) }));
      const split = splitFrom(others, whole, args.userPays ?? true);
      if (args.always) {
        if (others[0]?.amount !== undefined)
          throw badRequest(
            'Amounts belong to this purchase only. Give percentages, or equal parts, to always share this shop.',
          );
        if (whole.amount > 0 || (split.mine === 0 && split.others.length === 1))
          throw badRequest('Only a purchase that is divided can be shared like this every time.');
      }
      const shared = await sharePurchase(db, whole.id, split);
      if (args.always !== undefined)
        await alwaysShare(db, shared.whole, args.always ? split : null);
      const mine = shared.parts.filter((p) => !personOn(p));
      return {
        status: {
          shared: 'Shared.',
          waiting:
            'Still pending at the bank. Passbook divides it like this by itself once it is settled.',
          on_account: `All of it is on ${others[0]?.person.name}'s account.`,
        }[shared.state],
        purchase: names.transaction(shared.whole),
        usersPart:
          shared.state === 'shared'
            ? amount(
                mine.reduce((sum, p) => sum + p.amount, 0),
                shared.whole.currency,
              )
            : null,
        others: partsOf(
          shared.parts.filter((p) => personOn(p)),
          names,
        ),
        ...(args.always === undefined ? {} : { everyPurchaseThere: args.always }),
      };
    },
  ),

  tool(
    'record_payback',
    {
      title: 'Record a payback',
      description:
        'Someone paid the user back for shared costs, or the user paid them. It changes what they owe, and counts as no income and no spending. Give the transaction it arrived in, or for cash the amount.',
      inputSchema: {
        person: said('The person'),
        transactionId: transactionId.optional(),
        cash: z
          .object({
            amount: z
              .number()
              .int()
              .describe(
                'Minor units: above 0 when they gave it to the user, below 0 when the user gave it to them',
              ),
            currency: currencyCode.optional(),
            date: theDay,
            idempotencyKey: retryKey,
          })
          .optional()
          .describe('Only for cash. A bank or payment app has a transaction to give instead'),
      },
      annotations: CHANGE,
    },
    async (args, { db, currencyOf }) => {
      if ((args.transactionId === undefined) === (args.cash === undefined))
        throw badRequest('Give either the transaction or the cash.');
      const names = await openNames(db);
      const person = names.person(args.person);
      const saved = args.cash
        ? await settleInCash(db, person, args.cash.amount, names.categories, {
            currency: currencyOf(args.cash.currency),
            date: args.cash.date,
            idempotencyKey: args.cash.idempotencyKey,
          })
        : await putOnAccount(db, args.transactionId!, person);
      return { person: person.name, transaction: await shown(db, names, saved) };
    },
  ),

  tool(
    'add_their_purchase',
    {
      title: 'Add something someone else paid for',
      description:
        "Someone else paid, and part of it is the user's: a dinner a friend put on their card. The user's part becomes spending in its category and comes off what that person owes.",
      inputSchema: {
        person: said('Who paid'),
        name: z.string().trim().min(1).max(200).describe('What it was, or the shop'),
        usersPart: minorUnits.describe("The user's own part in minor units, without a sign"),
        currency: currencyCode.optional(),
        category: said('The category'),
        date: theDay,
        idempotencyKey: retryKey,
      },
      annotations: ADD,
    },
    async (args, { db, currencyOf }) => {
      const names = await openNames(db);
      const person = names.person(args.person);
      const category = names.category(args.category);
      const { mine } = await addTheirPurchase(
        db,
        person,
        { name: args.name, mine: args.usersPart, categoryId: category.id },
        names.categories,
        {
          currency: currencyOf(args.currency),
          date: args.date,
          idempotencyKey: args.idempotencyKey,
        },
      );
      return { person: person.name, transaction: await shown(db, names, mine) };
    },
  ),
];
