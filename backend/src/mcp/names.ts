import {
  buildTreatmentContext,
  cameBack,
  indexMoneyBack,
  moneyBackByPurchase,
  peopleIn,
  personOn,
  plainTags,
  type Account,
  type Category,
  type Tag,
  type Transaction,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { categoriesTable, tagsTable } from '../db/tables';
import { listAccounts } from '../services/accounts';
import { moneyBackAround } from '../services/counting';
import { getSettings } from '../services/settings';
import { badRequest } from '../util/errors';
import { amount } from './answers';

/**
 * People say names and the database wants ids, so every tool takes either. A
 * name that could be more than one thing is never guessed at: the answer lists
 * what there is, and the assistant picks one or asks you.
 */

interface Named {
  id: string;
  name: string;
}

/** The longest list of names an answer carries. */
const LISTED = 100;

const plain = (text: string) => text.normalize('NFC').trim().toLowerCase();
const words = (text: string) =>
  plain(text)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

const some = (list: readonly Named[], show: (x: Named) => string) =>
  list.length === 0
    ? 'none yet'
    : list.slice(0, LISTED).map(show).join(', ') +
      (list.length > LISTED ? ` and ${list.length - LISTED} more` : '');

/**
 * The one an id or a name stands for. A name is the whole name, or whole words
 * that only one of them has: "Sam" is Sam Carter, and never Samantha.
 */
export function theOne<T extends Named>(
  list: readonly T[],
  said: string,
  kind: { one: string; many: string; hint?: string },
): T {
  const byId = list.find((x) => x.id === said);
  if (byId) return byId;
  const wanted = words(said);
  let found = list.filter((x) => plain(x.name) === plain(said));
  if (found.length === 0 && wanted.length > 0)
    found = list.filter((x) => {
      const have = words(x.name);
      return wanted.every((w) => have.includes(w));
    });
  if (found.length === 1) return found[0]!;
  throw badRequest(
    found.length > 1
      ? `"${said}" could be more than one of the ${kind.many}: ${some(found, (x) => `${x.name} (id ${x.id})`)}. Say which by its id.`
      : `There is no ${kind.one} called "${said}". The ${kind.many}: ${some(list, (x) => x.name)}.${kind.hint ? ` ${kind.hint}` : ''}`,
    'no_such_name',
  );
}

export class Names {
  readonly people: Tag[];
  readonly tags: Tag[];
  private readonly byId: ReadonlyMap<string, string>;

  constructor(
    readonly accounts: readonly Account[],
    readonly categories: readonly Category[],
    allTags: readonly Tag[],
  ) {
    this.people = peopleIn(allTags);
    this.tags = plainTags(allTags);
    this.byId = new Map([...accounts, ...categories, ...allTags].map((x) => [x.id, x.name]));
  }

  of(id: string | null): string | null {
    return id === null ? null : (this.byId.get(id) ?? id);
  }

  knows(id: string): boolean {
    return this.byId.has(id);
  }

  account(said: string): Account {
    return theOne(this.accounts, said, { one: 'account', many: 'accounts' });
  }

  /** One that can be given to something. Archived ones are only there to look back at. */
  category(said: string, { archived = false } = {}): Category {
    return theOne(
      this.categories.filter((c) => archived || !c.archived),
      said,
      { one: 'category', many: 'categories' },
    );
  }

  person(said: string): Tag {
    return theOne(this.people, said, {
      one: 'person',
      many: 'people costs are shared with',
      hint: 'Someone new is added with add_person.',
    });
  }

  tag(said: string): Tag {
    return theOne(this.tags, said, { one: 'tag', many: 'tags' });
  }

  /** A transaction as every tool shows it. */
  transaction(t: Transaction, moneyBack?: MoneyBackShown) {
    return {
      id: t.id,
      date: t.date,
      name: t.name,
      rawName: t.rawName,
      amount: amount(t.amount, t.currency),
      accountId: t.accountId,
      account: this.of(t.accountId),
      category: this.of(t.categoryId),
      categoryId: t.categoryId,
      kind: t.kind,
      pending: t.pending,
      reviewed: t.reviewed,
      leftOutOfReports: t.excluded,
      linkedTransfer: Boolean(t.transferLinkId),
      tags: this.tags.filter((tag) => t.tagIds.includes(tag.id)).map((tag) => tag.name),
      onAccountOf: this.of(personOn(t)),
      partOf: t.splitParentId,
      notes: t.notes,
      ...moneyBack,
    };
  }
}

/** What came back for a purchase, or the purchase that an entry came back for. */
export interface MoneyBackShown {
  /** After what came back. */
  cost?: ReturnType<typeof amount>;
  cameBack?: ReturnType<typeof amount>;
  stillExpected?: ReturnType<typeof amount>;
  moneyBackFor?: { id: string; name: string; date: string };
  /** Cash back that was taken out of a card. */
  isCashBack?: true;
}

/** For a page of transactions; whole entries and their parts alike. */
export async function moneyBackFor(
  db: D1Database,
  txns: readonly Transaction[],
): Promise<(t: Transaction) => MoneyBackShown | undefined> {
  const { moneyBack, related } = await moneyBackAround(
    db,
    txns.map((t) => t.splitParentId ?? t.id),
    { expected: true },
  );
  if (moneyBack.length === 0) return () => undefined;
  const byId = new Map(related.map((t) => [t.id, t]));
  const index = indexMoneyBack(moneyBack);
  // As the totals count it: without a credit that was left out of reports, for one.
  const { moneyPolicies } = await getSettings(db);
  const came = moneyBackByPurchase(
    related,
    buildTreatmentContext(moneyPolicies, [], [], { moneyBack, transactions: related }),
  );
  return (t) => {
    const whole = t.splitParentId ?? t.id;
    const settled = index.byCredit.get(whole);
    if (settled) {
      const purchase = settled.purchaseId === null ? undefined : byId.get(settled.purchaseId);
      if (!purchase) return settled.purchaseId === null ? { isCashBack: true } : undefined;
      return { moneyBackFor: { id: purchase.id, name: purchase.name, date: purchase.date } };
    }
    // What a part of a purchase cost is in the whole.
    if (t.splitParentId !== null) return undefined;
    const { expected } = cameBack(whole, index);
    const back = came.get(whole) ?? 0;
    return {
      ...(back > 0
        ? { cost: amount(t.amount + back, t.currency), cameBack: amount(back, t.currency) }
        : {}),
      ...(expected > 0 ? { stillExpected: amount(expected, t.currency) } : {}),
    };
  };
}

export async function openNames(db: D1Database): Promise<Names> {
  const [accounts, categories, tags] = await Promise.all([
    listAccounts(db, { includeHidden: true }),
    selectAll(db, categoriesTable, '', [], '"order", name'),
    selectAll(db, tagsTable, '', [], 'name'),
  ]);
  return new Names(accounts, categories, tags);
}
