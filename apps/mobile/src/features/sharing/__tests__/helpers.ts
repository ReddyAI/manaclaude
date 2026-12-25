import {
  DEFAULT_SETTINGS,
  NO_SHARING,
  type FinanceDataset,
  type Sharing,
  type Tag,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { buildLookups } from '../../../data/selectors';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { resetKeeperForTests } from '../keeper';

export const SAM: Tag = { id: 'tag_person_sam', name: 'Sam Rivera', color: 'c2' };
export const PRIYA: Tag = { id: 'tag_person_priya', name: 'Priya', color: 'c4' };

/** Equal parts with the people given. */
export const equally = (...people: Tag[]) => ({
  mine: 1,
  others: people.map((p) => ({ person: p.id, weight: 1 })),
});

/** Sample data with two people to share with, and nothing shared yet. */
export function withPeople(sharing: Partial<Sharing> = {}): FinanceDataset {
  const data = createSampleData();
  const next = { ...data, tags: [...data.tags, SAM, PRIYA] };
  setFinance(next);
  updateSettings({ ...DEFAULT_SETTINGS, sharing: { ...NO_SHARING, ...sharing } });
  resetKeeperForTests();
  return next;
}

/** An ordinary posted purchase in dollars, the newest that fits. */
export function purchase(where: (t: Transaction) => boolean = () => true): Transaction {
  const found = getFinance().transactions.find(
    (t) =>
      t.amount < -1000 &&
      t.currency === 'USD' &&
      t.kind === 'regular' &&
      !t.pending &&
      !t.isSplitParent &&
      !t.splitParentId &&
      !t.transferLinkId &&
      t.categoryId !== null &&
      where(t),
  );
  if (!found) throw new Error('the sample has no such purchase');
  return found;
}

export const now = (id: string): Transaction => {
  const t = getFinance().transactions.find((x) => x.id === id);
  if (!t) throw new Error(`no transaction ${id}`);
  return t;
};

export const partsOf = (id: string): Transaction[] =>
  getFinance()
    .transactions.filter((t) => t.splitParentId === id)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

export const lookups = () => buildLookups(getFinance());
export const owes = (person: Tag) =>
  Object.fromEntries(lookups().shared.accounts.get(person.id)?.owes ?? []);

/** Changes one transaction in the store, as a sync would. */
export function change(id: string, patch: Partial<Transaction>): void {
  const data = getFinance();
  setFinance({
    ...data,
    transactions: data.transactions.map((t) => (t.id === id ? { ...t, ...patch } : t)),
  });
}

/** Money that came in, made from a sample row so every field is there. */
export function incoming(id: string, rawName: string, amount: number, date?: string): Transaction {
  const data = getFinance();
  const like = purchase();
  const made: Transaction = {
    ...like,
    id,
    rawName,
    name: rawName,
    amount,
    originalAmount: amount,
    date: date ?? data.transactions[0]!.date,
    categoryId: null,
    categorySource: null,
    aiCategoryConfidence: null,
    recurringId: null,
    reviewed: false,
    reviewedAt: null,
    userEditedFields: [],
    tagIds: [],
    notes: null,
    receiptId: null,
    merchantId: null,
    externalId: id,
  };
  setFinance({ ...data, transactions: [made, ...data.transactions] });
  return made;
}
