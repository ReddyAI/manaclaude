import {
  addDays,
  indexMoneyBack,
  ODD_DAYS,
  reviewer,
  sharedCosts,
  USUAL_DAYS,
  type Account,
  type Category,
  type LocalDate,
  type ReviewQuestion,
  type Settings,
  type Tag,
  type Transaction,
  type TransferLink,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { moneyBackTable, transactionsTable } from '../db/tables';

export interface ToReview {
  txn: Transaction;
  /** Null for a new entry without a question, where everything new is asked about. */
  question: ReviewQuestion | null;
}

/**
 * The entries that wait for you, newest first, with why each is asked: the
 * same ones as the app's list, by the same function. What is usual at a shop
 * is read from the last year or so; older entries are only read when nobody
 * has looked at them yet.
 */
export async function toReview(
  db: D1Database,
  books: {
    settings: Pick<Settings, 'askAbout' | 'sharing' | 'aiEnabled'>;
    accounts: readonly Account[];
    categories: readonly Category[];
    tags: readonly Tag[];
    links: readonly TransferLink[];
    today: LocalDate;
  },
): Promise<ToReview[]> {
  const { settings, today } = books;
  if (settings.askAbout === 'nothing') return [];
  const [transactions, moneyBack] = await Promise.all([
    selectAll(
      db,
      transactionsTable,
      `date >= ? OR reviewed = 0 OR split_parent_id IN (
        SELECT id FROM transactions WHERE reviewed = 0 AND is_split_parent = 1)`,
      [addDays(today, -(ODD_DAYS + USUAL_DAYS))],
      'date DESC, id',
    ),
    selectAll(db, moneyBackTable),
  ]);
  const review = reviewer({
    transactions,
    accounts: new Map(books.accounts.map((a) => [a.id, a])),
    categories: new Map(books.categories.map((c) => [c.id, c])),
    links: new Map(books.links.map((l) => [l.id, l])),
    shared: sharedCosts(transactions, books.tags),
    moneyBack: indexMoneyBack(moneyBack),
    ...(settings.sharing ? { sharing: settings.sharing } : {}),
    ...(settings.askAbout ? { askAbout: settings.askAbout } : {}),
    aiSorts: settings.aiEnabled,
    today,
  });
  return transactions.flatMap((txn) => {
    const state = review.of(txn);
    return state.state === 'ask' ? [{ txn, question: state.question }] : [];
  });
}
