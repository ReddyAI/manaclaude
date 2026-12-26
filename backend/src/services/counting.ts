import {
  buildTreatmentContext,
  type Category,
  type Id,
  type LocalDate,
  type MoneyBack,
  type Settings,
  type Transaction,
  type TransferLink,
  type TreatmentContext,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { moneyBackTable, transactionsTable } from '../db/tables';

/**
 * How entries count in spending and income, with the money that came back for a
 * purchase under that purchase. It can come months later, so whoever reads only
 * some days also needs the entries from here: see withMoneyBack.
 */
export interface Counting {
  ctx: TreatmentContext;
  /** Every entry that came back for a purchase, with the lines of a split one. */
  credits: Transaction[];
  /** What they came back for, by its id: whole purchases. */
  purchases: ReadonlyMap<Id, Transaction>;
  /** Linked and expected. */
  moneyBack: MoneyBack[];
  /** The day of each purchase that cash back comes off, by its id. */
  days: ReadonlyMap<Id, LocalDate>;
}

const ACTIVE = "status IN ('auto', 'confirmed')";
const LINKED = `SELECT purchase_id FROM money_back WHERE ${ACTIVE} UNION SELECT credit_id FROM money_back WHERE ${ACTIVE}`;

export async function loadCounting(
  db: D1Database,
  settings: Pick<Settings, 'moneyPolicies' | 'cardRewards'>,
  categories: readonly Category[],
  links: readonly TransferLink[],
): Promise<Counting> {
  const { moneyPolicies: policies, cardRewards } = settings;
  const [moneyBack, related, onCards] = await Promise.all([
    selectAll(db, moneyBackTable, `${ACTIVE} OR status = 'expected'`),
    selectAll(db, transactionsTable, `id IN (${LINKED}) OR split_parent_id IN (${LINKED})`),
    cardPurchases(db, settings),
  ]);
  const ids = new Set(moneyBack.flatMap((m) => (m.creditId === null ? [] : [m.creditId])));
  const known = new Set(related.map((t) => t.id));
  return {
    ctx: buildTreatmentContext(policies, categories, links, {
      moneyBack,
      transactions: [...related, ...onCards.filter((t) => !known.has(t.id))],
      ...(cardRewards ? { cardRewards } : {}),
    }),
    credits: related.filter((t) => ids.has(t.splitParentId ?? t.id)),
    purchases: new Map(related.flatMap((t) => (t.amount < 0 ? [[t.id, t]] : []))),
    moneyBack,
    days: new Map(onCards.map((t) => [t.id, t.date])),
  };
}

/**
 * What cash back is worked out from, where it comes off spending: everything
 * on those cards since the first day of the year that counting began in,
 * because a yearly limit counts from there.
 */
function cardPurchases(
  db: D1Database,
  { moneyPolicies, cardRewards }: Pick<Settings, 'moneyPolicies' | 'cardRewards'>,
): Promise<Transaction[]> {
  const cards = Object.entries(cardRewards ?? {});
  if (moneyPolicies.cashBack !== 'reduce_category' || cards.length === 0)
    return Promise.resolve([]);
  const since = cards.map(([, card]) => card.since).sort()[0]!;
  return selectAll(
    db,
    transactionsTable,
    'account_id IN (SELECT value FROM json_each(?)) AND date >= ?',
    [JSON.stringify(cards.map(([id]) => id)), `${since.slice(0, 4)}-01-01`],
  );
}

/** Money back for a few entries only, for a job that goes through them page by page. */
export async function moneyBackAround(
  db: D1Database,
  ids: readonly Id[],
  options: { expected?: boolean } = {},
) {
  const some = JSON.stringify(ids);
  const moneyBack = await selectAll(
    db,
    moneyBackTable,
    `(${ACTIVE}${options.expected ? " OR status = 'expected'" : ''}) AND (credit_id IN (SELECT value FROM json_each(?1)) OR purchase_id IN (SELECT value FROM json_each(?1)))`,
    [some],
  );
  if (moneyBack.length === 0) return { moneyBack, related: [] };
  const wanted = JSON.stringify(moneyBack.flatMap((m) => [m.purchaseId, m.creditId]));
  const related = await selectAll(
    db,
    transactionsTable,
    'id IN (SELECT value FROM json_each(?1)) OR split_parent_id IN (SELECT value FROM json_each(?1))',
    [wanted],
  );
  return { moneyBack, related };
}
