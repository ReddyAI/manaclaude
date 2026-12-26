import {
  dividedLike,
  dropSharingRule,
  isPersonTag,
  leaveAlone,
  letWait,
  NO_SHARING,
  noLongerAlone,
  othersCategoryId,
  personOn,
  putSharingRule,
  rememberPayer,
  sharedCosts,
  shareLines,
  shopRule,
  stopWaiting,
  validateSplit,
  whyNotShared,
  type Category,
  type CurrencyCode,
  type Id,
  type LocalDate,
  type MinorUnits,
  type SharedPurchase,
  type ShareSplit,
  type Sharing,
  type Tag,
  type Transaction,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { categoriesTable, tagsTable, transactionsTable } from '../db/tables';
import { badRequest, notFound } from '../util/errors';
import { newId } from '../util/ids';
import { addCashTransaction } from './cash';
import { editTransaction, type TransactionPatch } from './edits';
import { changeSettings, getSettings } from './settings';
import { splitTransaction, undoSplit } from './splits';
import { getTransaction } from './transactions';

/**
 * Costs shared with other people, for an assistant you connected. The app
 * takes the same steps (features/sharing/actions.ts there), one request each,
 * so that it can show them at once; here one call does them all. What a shared
 * purchase is made of, and who owes what, is in the shared package.
 */

export async function changeSharing(
  db: D1Database,
  recipe: (s: Sharing) => Sharing,
): Promise<void> {
  await changeSettings(db, (settings) => {
    const before = settings.sharing ?? NO_SHARING;
    const next = recipe(before);
    return next === before ? settings : { ...settings, sharing: next };
  });
}

/** A transaction with the parts it was split into. Any of its parts stands for the whole. */
export async function wholeOf(db: D1Database, id: Id) {
  const txn = await getTransaction(db, id);
  const whole = txn?.splitParentId ? await getTransaction(db, txn.splitParentId) : txn;
  if (!whole) throw notFound('Transaction not found.');
  const parts = whole.isSplitParent
    ? await selectAll(
        db,
        transactionsTable,
        'split_parent_id = ?',
        [whole.id],
        'created_at, length(id), id',
      )
    : [];
  return { whole, parts };
}

const purchaseOf = (whole: Transaction, parts: readonly Transaction[], people: readonly Tag[]) =>
  sharedCosts([whole, ...parts], people).purchases.get(whole.id);

const withoutPeople = (tagIds: readonly Id[]) => tagIds.filter((t) => !isPersonTag(t));

/** What puts a whole transaction on someone's account. */
const onAccountOf = (txn: Transaction, person: Id): TransactionPatch => ({
  kind: 'transfer',
  tagIds: [...withoutPeople(txn.tagIds), person],
  reviewed: true,
});

export interface SharedPurchaseResult {
  /**
   * `waiting`: it is still pending, and is divided once the bank settles it.
   * `on_account`: all of it is one other person's.
   */
  state: 'shared' | 'waiting' | 'on_account';
  whole: Transaction;
  /** Empty unless `state` is `shared`. */
  parts: Transaction[];
}

/** Divides a purchase with other people, or divides a shared one in another way. */
export async function sharePurchase(
  db: D1Database,
  id: Id,
  split: ShareSplit,
): Promise<SharedPurchaseResult> {
  const [{ whole, parts }, people, categories] = await Promise.all([
    wholeOf(db, id),
    selectAll(db, tagsTable),
    selectAll(db, categoriesTable),
  ]);
  const purchase = purchaseOf(whole, parts, people);
  if (purchase && purchase.mine.length > 1)
    throw badRequest(
      'Your own part of this purchase is split by category too, and dividing it again would lose that. Undo the split first.',
      'not_shared',
    );
  // As it is before anyone has a part of it.
  const plain: Transaction = {
    ...whole,
    isSplitParent: whole.isSplitParent && !purchase,
    ...(personOn(whole) ? { kind: 'regular', tagIds: withoutPeople(whole.tagIds) } : {}),
  };
  const why = whyNotShared(plain);
  if (why) throw badRequest(why, 'not_shared');

  const settled = (s: Sharing) => stopWaiting(noLongerAlone(s, whole.id), [whole.id]);
  const [first, ...more] = split.others;
  if (split.mine === 0 && first && more.length === 0) {
    if (purchase) await undoSplit(db, whole.id);
    const saved = await editTransaction(db, whole.id, onAccountOf(whole, first.person));
    await changeSharing(db, settled);
    return { state: 'on_account', whole: saved, parts: [] };
  }

  const names = new Map(people.map((p) => [p.id, p.name]));
  const lines = shareLines(plain, split, {
    nameOf: (person) => names.get(person) ?? 'Someone',
    othersCategoryId: othersCategoryId(categories),
    mine: purchase?.mine[0],
  });
  if (!plain.pending) {
    const check = validateSplit(plain, lines);
    if (!check.ok) throw badRequest(check.error, 'invalid_split');
  }
  if (purchase) await undoSplit(db, whole.id);
  const saved = await editTransaction(db, whole.id, {
    kind: plain.kind,
    tagIds: plain.tagIds,
    reviewed: true,
  });
  if (plain.pending) {
    // Banks change a pending purchase, so the app divides it once it is settled.
    await changeSharing(db, (s) => letWait(noLongerAlone(s, whole.id), whole.id, split));
    return { state: 'waiting', whole: saved, parts: [] };
  }
  const made = await splitTransaction(db, {
    parentTransactionId: whole.id,
    lines,
    // The same as the app's, so the two of them never divide one purchase twice.
    idempotencyKey: `share_${whole.id}`,
  });
  await changeSharing(db, settled);
  return { state: 'shared', whole: made.parent, parts: made.children };
}

/** Everything from a shop is divided like this from now on, or no longer is. */
export async function alwaysShare(
  db: D1Database,
  purchase: Transaction,
  split: ShareSplit | null,
): Promise<void> {
  await changeSharing(db, (s) => {
    const had = shopRule(s, purchase.name, purchase.date);
    if (!split) return had ? dropSharingRule(s, had.id) : s;
    return putSharingRule(s, {
      id: newId('share'),
      on: 'shop',
      match: purchase.name,
      split,
      since: had?.since ?? purchase.date,
    });
  });
}

/** One entry again, with what you set on your own part of it. */
async function putTogether(
  db: D1Database,
  whole: Transaction,
  shared: SharedPurchase | undefined,
): Promise<Transaction> {
  const back = await undoSplit(db, whole.id);
  const [own, ...more] = shared?.mine ?? [];
  if (!own || more.length > 0) return back;
  return editTransaction(db, whole.id, {
    ...(own.categoryId === whole.categoryId ? {} : { categoryId: own.categoryId }),
    ...(own.tagIds.join() === whole.tagIds.join() ? {} : { tagIds: own.tagIds }),
  });
}

/**
 * A refund that isn't for this purchase after all is no longer divided like it.
 * False when it wasn't. It may be divided again for the purchase it is really for.
 */
export async function undoRefundShare(
  db: D1Database,
  refundId: Id,
  purchaseId: Id,
): Promise<boolean> {
  const [refund, purchase, people] = await Promise.all([
    wholeOf(db, refundId),
    wholeOf(db, purchaseId),
    selectAll(db, tagsTable),
  ]);
  const shared = purchaseOf(refund.whole, refund.parts, people);
  if (!dividedLike(shared, purchaseOf(purchase.whole, purchase.parts, people))) return false;
  await putTogether(db, refund.whole, shared);
  return true;
}

/**
 * Puts a split or shared purchase back together, or takes a whole transaction
 * off someone's account. A shared one stays yours after that, whatever is
 * always shared.
 */
export async function undoShareOrSplit(db: D1Database, id: Id): Promise<Transaction> {
  const [{ whole, parts }, people] = await Promise.all([wholeOf(db, id), selectAll(db, tagsTable)]);
  const mineAgain = () => changeSharing(db, (s) => leaveAlone(s, whole.id));
  if (whole.isSplitParent) {
    const purchase = purchaseOf(whole, parts, people);
    if (purchase) await mineAgain();
    return putTogether(db, whole, purchase);
  }
  if (personOn(whole)) {
    await mineAgain();
    return editTransaction(db, whole.id, {
      kind: 'regular',
      tagIds: withoutPeople(whole.tagIds),
    });
  }
  const { sharing = NO_SHARING } = await getSettings(db);
  if (!sharing.waiting.some((w) => w.transactionId === whole.id))
    throw badRequest('This transaction is not split or shared.', 'not_shared');
  await mineAgain();
  return whole;
}

/**
 * Puts a whole transaction on someone's account: money they paid you back, or
 * something you paid for them. It is no income and no spending then.
 */
export async function putOnAccount(db: D1Database, id: Id, person: Tag): Promise<Transaction> {
  const txn = await getTransaction(db, id);
  if (!txn) throw notFound('Transaction not found.');
  // Banks and rules often call a payment between people a transfer already.
  const why = whyNotShared({ ...txn, kind: txn.kind === 'transfer' ? 'regular' : txn.kind });
  if (why) throw badRequest(why, 'not_shared');
  const saved = await editTransaction(db, id, onAccountOf(txn, person.id));
  await changeSharing(db, (s) => {
    const kept = stopWaiting(noLongerAlone(s, id), [id]);
    return txn.amount > 0 ? rememberPayer(kept, person, txn) : kept;
  });
  return saved;
}

interface CashLine {
  currency: CurrencyCode;
  date: LocalDate;
  /** The same one again changes nothing twice. */
  idempotencyKey?: string;
}

/** They gave you cash (above 0), or you gave them some. */
export function settleInCash(
  db: D1Database,
  person: Tag,
  amount: MinorUnits,
  categories: readonly Category[],
  line: CashLine,
): Promise<Transaction> {
  return addCashTransaction(db, {
    ...line,
    amount,
    name: amount > 0 ? `Cash from ${person.name}` : `Cash to ${person.name}`,
    categoryId: othersCategoryId(categories),
    kind: 'transfer',
    tagIds: [person.id],
  });
}

/**
 * They paid for something and part of it is yours: your part is spending in
 * its category, and comes off what they owe you. The two entries even out, so
 * the cash account's balance stays as it is.
 */
export async function addTheirPurchase(
  db: D1Database,
  person: Tag,
  entry: { name: string; mine: MinorUnits; categoryId: Id },
  categories: readonly Category[],
  { idempotencyKey, ...line }: Required<CashLine>,
): Promise<{ mine: Transaction; theirs: Transaction }> {
  const mine = await addCashTransaction(db, {
    ...line,
    amount: -entry.mine,
    name: entry.name,
    categoryId: entry.categoryId,
    idempotencyKey: `${idempotencyKey}_mine`,
  });
  const theirs = await addCashTransaction(db, {
    ...line,
    amount: entry.mine,
    name: `${person.name} paid: ${entry.name}`.slice(0, 200),
    categoryId: othersCategoryId(categories),
    kind: 'transfer',
    tagIds: [person.id],
    idempotencyKey: `${idempotencyKey}_theirs`,
  });
  return { mine, theirs };
}
