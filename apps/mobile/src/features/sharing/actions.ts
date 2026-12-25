import {
  isPersonTag,
  NO_SHARING,
  personOn,
  shareLines,
  sharedCosts,
  todayLocal,
  whyNotShared,
  type CashRequest,
  type CashResponse,
  type CurrencyCode,
  type Id,
  type LocalDate,
  type MinorUnits,
  type ShareSplit,
  type Sharing,
  type Tag,
  type Transaction,
  type TransactionPatchRequest,
  type TransactionResponse,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { newRetryKey, sendKeyed } from '../../data/backend/retryKey';
import {
  canSaveToBackend,
  mergeTransactions,
  persist,
  refreshDataset,
} from '../../data/backend/sync';
import { getSettings, updateSettings } from '../../data/settingsStore';
import { getFinance, updateFinance } from '../../data/store';
import { deleteTag, putTag, putTagInData } from '../tags/actions';
import {
  editTransaction,
  newId,
  setReviewed,
  splitAgain,
  splitTransaction,
  undoSplit,
} from '../transactions/actions';
import { applyAddCash, pickCashAccount } from '../transactions/cash';
import type { ShareAsk } from '../transactions/reviewQueue';
import {
  forgetPerson,
  leaveAlone,
  letWait,
  noLongerAlone,
  othersCategoryId,
  rememberPayer,
  stopWaiting,
} from './sharing';

/**
 * Costs shared with other people. A shared purchase is an ordinary split on
 * the backend, so nothing new is stored there: see sharing/ledger.ts in the
 * shared package for how who owes what is read back from it.
 */

export const getSharing = (): Sharing => getSettings().sharing ?? NO_SHARING;

export function changeSharing(recipe: (s: Sharing) => Sharing): void {
  const before = getSharing();
  const next = recipe(before);
  if (next !== before) updateSettings({ sharing: next });
}

const find = (id: Id) => getFinance().transactions.find((t) => t.id === id);
/** What puts a whole transaction on someone's account. */
const onAccountOf = (txn: Transaction, person: Id): TransactionPatchRequest => ({
  kind: 'transfer',
  tagIds: [...txn.tagIds.filter((t) => !isPersonTag(t)), person],
});
const nameOf = (person: Id) => getFinance().tags.find((t) => t.id === person)?.name ?? 'Someone';

/** The same on every device, so two of them dividing one purchase make one split. */
const shareKey = (transactionId: Id) => `share_${transactionId}`;

/**
 * Divides a purchase with other people, or a pending one as soon as it posts.
 * Returns what is wrong, or null. By hand it counts as reviewed; what the app
 * divides by itself still waits for your check.
 */
export function sharePurchase(id: Id, split: ShareSplit, byHand = true): string | null {
  const txn = find(id);
  if (!txn) return 'This transaction is no longer there.';
  const why = whyNotShared(txn);
  if (why) return why;
  if (byHand) changeSharing((s) => noLongerAlone(s, id));
  const [first, ...more] = split.others;
  // All of it for one person needs no split.
  if (split.mine === 0 && first && more.length === 0) {
    putOnAccount(id, first.person, byHand);
    return null;
  }
  if (txn.pending) {
    changeSharing((s) => letWait(s, id, split));
    if (byHand && !txn.reviewed) setReviewed(id, true);
    return null;
  }
  const lines = shareLines(txn, split, {
    nameOf,
    othersCategoryId: othersCategoryId(getFinance().categories),
  });
  return splitTransaction(id, lines, shareKey(id), byHand);
}

/** Divides a shared purchase in another way. Your part keeps its category, tags and note. */
export function changeShare(id: Id, split: ShareSplit): string | null {
  const data = getFinance();
  const purchase = sharedCosts(data.transactions, data.tags).purchases.get(id);
  if (!purchase) return sharePurchase(id, split);
  const [first, ...more] = split.others;
  if (split.mine === 0 && first && more.length === 0) {
    undoSplit(id, { ...onAccountOf(purchase.whole, first.person), reviewed: true });
    return null;
  }
  const lines = shareLines(purchase.whole, split, {
    nameOf,
    othersCategoryId: othersCategoryId(data.categories),
    mine: purchase.mine[0],
  });
  return splitAgain(id, lines, shareKey(id));
}

/** The purchase is yours alone again, and stays so. What your part said is kept. */
export function stopSharing(id: Id): void {
  const data = getFinance();
  changeSharing((s) => leaveAlone(s, id));
  const purchase = sharedCosts(data.transactions, data.tags).purchases.get(id);
  if (!purchase) return;
  const { whole, mine } = purchase;
  const [own] = mine;
  const keep: TransactionPatchRequest = {};
  if (own && mine.length === 1) {
    if (own.categoryId !== whole.categoryId) keep.categoryId = own.categoryId;
    if (own.tagIds.join() !== whole.tagIds.join()) keep.tagIds = own.tagIds;
  }
  undoSplit(id, keep);
}

/**
 * Puts a whole transaction on someone's account: money they paid you back, or
 * something you paid for them alone. It is no income and no spending then.
 */
export function putOnAccount(id: Id, person: Id, byHand = true): void {
  const txn = find(id);
  if (!txn) return;
  editTransaction(id, { ...onAccountOf(txn, person), ...(byHand ? { reviewed: true } : {}) });
  if (!byHand) return;
  const tag = getFinance().tags.find((t) => t.id === person);
  changeSharing((s) => {
    const kept = stopWaiting(noLongerAlone(s, id), [id]);
    return tag && txn.amount > 0 ? rememberPayer(kept, tag, txn) : kept;
  });
}

/** Counts it as your own income or spending again, and never moves it back by itself. */
export function takeOffAccount(id: Id): void {
  const txn = find(id);
  if (!txn || !personOn(txn)) return;
  changeSharing((s) => leaveAlone(s, id));
  editTransaction(id, { kind: 'regular', tagIds: txn.tagIds.filter((t) => !isPersonTag(t)) });
}

/** Yes to a question in the review queue. */
export function answerAsk(id: Id, ask: ShareAsk): void {
  if (ask.kind === 'payback') putOnAccount(id, ask.person);
  else sharePurchase(id, ask.split);
}

/** Renames someone. Throws what the backend said. */
export async function renamePerson(person: Tag, name: string): Promise<void> {
  const body = { name: name.trim(), color: person.color };
  putTagInData(canSaveToBackend() ? (await putTag(person.id, body)).tag : { ...person, ...body });
}

/** Removes someone with nothing on their account. Throws what the backend said. */
export async function removePerson(person: Id): Promise<void> {
  if (canSaveToBackend()) await deleteTag(person);
  changeSharing((s) => forgetPerson(s, person));
  updateFinance((d) => ({ ...d, tags: d.tags.filter((t) => t.id !== person) }));
  if (canSaveToBackend()) await refreshDataset();
}

interface CashLine {
  /** With its sign: below 0 leaves the wallet. */
  amount: MinorUnits;
  categoryId: Id;
  name: string;
  /** Whose account it goes on; null for your own spending. */
  person: Id | null;
}

/**
 * Cash entries on someone's account. There is no kind in a cash request, so
 * the entry is made first and then put on their account.
 */
function addCash(
  lines: readonly CashLine[],
  currency: CurrencyCode,
  date: LocalDate,
): string | null {
  const before = getFinance();
  const wallet = pickCashAccount(before.accounts, currency);
  if (!wallet) return `Add a cash account in ${currency} first, under Accounts.`;
  const now = new Date().toISOString();
  const made = lines.map((line) => ({ line, id: newId('txn_cash'), key: newRetryKey() }));
  const onAccount = (person: Id) => ({ kind: 'transfer' as const, tagIds: [person] });
  updateFinance((d) => {
    let next = d;
    for (const { line, id } of made) {
      next = applyAddCash(next, {
        accountId: wallet.id,
        amount: Math.abs(line.amount),
        direction: line.amount < 0 ? 'expense' : 'income',
        categoryId: line.categoryId,
        name: line.name,
        date,
        id,
        now,
      });
      const { person } = line;
      if (person)
        next = {
          ...next,
          transactions: next.transactions.map((t) =>
            t.id === id ? { ...t, ...onAccount(person) } : t,
          ),
        };
    }
    return next;
  });
  void persist(
    'cash',
    before,
    async () => {
      const saved = [];
      for (const { line, id, key } of made) {
        const body: CashRequest = {
          amount: line.amount,
          currency,
          categoryId: line.categoryId,
          name: line.name,
          date,
          accountId: wallet.id,
          idempotencyKey: key,
        };
        let { transaction } = await sendKeyed(() => api<CashResponse>('POST', '/v1/cash', body));
        if (line.person)
          transaction = (
            await api<TransactionResponse>(
              'PATCH',
              `/v1/transactions/${transaction.id}`,
              onAccount(line.person),
            )
          ).transaction;
        saved.push({ id, transaction });
      }
      return saved;
    },
    {
      onSaved: (saved) =>
        mergeTransactions(
          saved.map((x) => x.transaction),
          Object.fromEntries(saved.map((x) => [x.id, x.transaction.id])),
        ),
      refreshAfter: true,
    },
  );
  return null;
}

/** They gave you cash (above 0), or you gave them some. Returns what is wrong, or null. */
export function settleInCash(
  person: Tag,
  amount: MinorUnits,
  currency: CurrencyCode,
  date: LocalDate = todayLocal(),
): string | null {
  const categoryId = othersCategoryId(getFinance().categories);
  if (!categoryId) return 'Make a category for transfers first, under Categories.';
  return addCash(
    [
      {
        amount,
        categoryId,
        name: amount > 0 ? `Cash from ${person.name}` : `Cash to ${person.name}`,
        person: person.id,
      },
    ],
    currency,
    date,
  );
}

/**
 * They paid for something and part of it is yours: your part is spending in
 * its category, and comes off what they owe you. The two entries even out, so
 * the cash account's balance stays as it is.
 */
export function addTheirPurchase(
  person: Tag,
  entry: {
    name: string;
    mine: MinorUnits;
    currency: CurrencyCode;
    categoryId: Id;
    date: LocalDate;
  },
): string | null {
  const others = othersCategoryId(getFinance().categories);
  if (!others) return 'Make a category for transfers first, under Categories.';
  const name = entry.name.trim() || `Paid by ${person.name}`;
  return addCash(
    [
      { amount: -entry.mine, categoryId: entry.categoryId, name, person: null },
      {
        amount: entry.mine,
        categoryId: others,
        name: `${person.name} paid: ${name}`.slice(0, 200),
        person: person.id,
      },
    ],
    entry.currency,
    entry.date,
  );
}
