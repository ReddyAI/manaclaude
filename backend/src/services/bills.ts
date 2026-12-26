import {
  billWithout,
  editedBill,
  forgetMatch,
  isTiedByHand,
  merchantKey,
  parseDateWithFormat,
  tieCharge,
  untieCharge,
  whyNotCharge,
  type Alike,
  type BillChange,
  type ChargeMatch,
  type Id,
  type LocalDate,
  type RecurringEditRequest,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { bulkUpdateSpecs, toStatement } from '../db/bulk';
import { insertStatement, selectAll, selectOne, updateStatement } from '../db/table';
import { recurringTable, transactionsTable } from '../db/tables';
import { recurringNameKey } from '../nightly/transactions';
import { nameWrites } from '../nightly/store';
import { badRequest, notFound } from '../util/errors';
import { nowIso } from '../util/ids';
import { guardedWrite, transactionForWrite } from './account-writes';

/**
 * Bills, subscriptions and pay changed by hand. What you set is noted with the
 * day (`edits`), and names you tied go into `matches`: the nightly run reads
 * both, so it keeps to them.
 */

/** Newest charges looked at when a bill's own state is worked out: years of a weekly one. */
const CHARGES_MAX = 600;
/** Transactions without a bill looked through for others like the one you tie. */
const ALIKE_MAX = 3_000;

async function billById(db: D1Database, id: Id): Promise<RecurringItem> {
  const item = await selectOne(db, recurringTable, 'id = ?', [id]);
  if (!item) throw notFound('Recurring item not found.');
  return item;
}

const chargesOf = (db: D1Database, id: Id): Promise<Transaction[]> =>
  selectAll(
    db,
    transactionsTable,
    'recurring_id = ? AND split_parent_id IS NULL',
    [id],
    `date DESC, id DESC LIMIT ${CHARGES_MAX}`,
  );

/** Saves the fields that changed, and the name the bill is looked up by at night. */
function billWrites(
  db: D1Database,
  before: RecurringItem,
  item: RecurringItem,
): D1PreparedStatement[] {
  const changes = Object.fromEntries(
    Object.entries(item).filter(
      ([field, value]) =>
        JSON.stringify(value) !== JSON.stringify(before[field as keyof RecurringItem]),
    ),
  ) as Partial<RecurringItem>;
  if (Object.keys(changes).length === 0) return [];
  return [
    updateStatement(db, recurringTable, { id: item.id }, changes),
    ...(item.accountId
      ? nameWrites(db, 'recurring', [
          { id: item.id, key: recurringNameKey(item.accountId, item.name, item.expectedAmount) },
        ])
      : []),
  ];
}

const chargeWrites = (db: D1Database, charges: readonly Transaction[]): D1PreparedStatement[] =>
  bulkUpdateSpecs(
    transactionsTable,
    charges.map((t) => ({
      key: { id: t.id },
      changes: {
        recurringId: t.recurringId,
        userEditedFields: t.userEditedFields,
        updatedAt: t.updatedAt,
      },
    })),
  ).map((spec) => toStatement(db, spec));

const wrongSign = () =>
  badRequest(
    'expectedAmount: bills and subscriptions are money out (below 0); income is money in (above 0).',
    'invalid_body',
  );

async function exists(db: D1Database, table: 'accounts' | 'categories', id: Id | null | undefined) {
  if (!id) return;
  if (!(await db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).bind(id).first()))
    throw badRequest(
      table === 'accounts'
        ? 'accountId: this account does not exist.'
        : 'categoryId: this category does not exist.',
      'invalid_body',
    );
}

export type NewBill = Pick<
  RecurringItem,
  | 'id'
  | 'name'
  | 'kind'
  | 'frequency'
  | 'expectedAmount'
  | 'currency'
  | 'accountId'
  | 'categoryId'
  | 'nextDueDate'
  | 'isVariable'
>;

/**
 * Adds a bill, subscription or income under the id it was given: the same
 * request again answers with the saved one. The nightly run ties it to its
 * transactions by account, name and sign.
 */
export async function addBill(
  db: D1Database,
  bill: NewBill,
): Promise<{ recurring: RecurringItem; created: boolean }> {
  if ((bill.kind === 'income') !== bill.expectedAmount > 0) throw wrongSign();
  if (bill.nextDueDate !== null && !parseDateWithFormat(bill.nextDueDate, 'YYYY-MM-DD'))
    throw badRequest('nextDueDate: use a real date as YYYY-MM-DD.', 'invalid_body');
  await exists(db, 'accounts', bill.accountId);
  await exists(db, 'categories', bill.categoryId);
  const before = await selectOne(db, recurringTable, 'id = ?', [bill.id]);
  if (before) return { recurring: before, created: false };
  const item: RecurringItem = {
    ...bill,
    merchantId: null,
    lastDate: null,
    status: 'active',
    decision: null,
    priceHistory: [],
    detectedBy: 'user',
    aiConfidence: null,
  };
  await db.batch([
    insertStatement(db, recurringTable, item),
    ...(item.accountId
      ? nameWrites(db, 'recurring', [
          { id: item.id, key: recurringNameKey(item.accountId, item.name, item.expectedAmount) },
        ])
      : []),
  ]);
  return { recurring: item, created: true };
}

/** Saves what you changed on a bill. */
export async function editBill(
  db: D1Database,
  id: Id,
  patch: RecurringEditRequest,
  today: LocalDate,
): Promise<BillChange> {
  const before = await billById(db, id);
  const { matches: kept, ...fields } = patch;
  await exists(db, 'accounts', fields.accountId);
  await exists(db, 'categories', fields.categoryId);
  if (fields.nextDueDate && !parseDateWithFormat(fields.nextDueDate, 'YYYY-MM-DD'))
    throw badRequest('nextDueDate: use a real date as YYYY-MM-DD.', 'invalid_body');
  const kind = fields.kind ?? before.kind;
  const amount = fields.expectedAmount ?? before.expectedAmount;
  if (
    ('kind' in fields || 'expectedAmount' in fields) &&
    kind !== 'transfer' &&
    (kind === 'income') !== amount > 0
  )
    throw wrongSign();
  const same = (a: ChargeMatch, b: ChargeMatch) => a.name === b.name && a.about === b.about;
  if (kept && !kept.every((k) => before.matches?.some((m) => same(m, k))))
    throw badRequest('matches: names can only be taken away here.', 'invalid_body');

  const needsCharges =
    kept !== undefined || fields.name !== undefined || fields.accountId !== undefined;
  let own = needsCharges ? await chargesOf(db, id) : [];
  let change: BillChange = {
    recurring: editedBill(before, fields, own, today),
    transactions: [],
  };
  const now = nowIso();
  for (const match of (before.matches ?? []).filter((m) => kept && !kept.some((k) => same(m, k)))) {
    const step = forgetMatch(change.recurring, match, own, now);
    const loose = new Set(step.transactions.map((t) => t.id));
    own = own.filter((t) => !loose.has(t.id));
    change = {
      recurring: step.recurring,
      transactions: [...change.transactions, ...step.transactions],
    };
  }
  const writes = [
    ...billWrites(db, before, change.recurring),
    ...chargeWrites(db, change.transactions),
  ];
  if (writes.length > 0) await db.batch(writes);
  return change;
}

/** Ties a charge to a bill, and with `alike` the others like it that have no bill yet. */
export async function tieToBill(
  db: D1Database,
  id: Id,
  transactionId: Id,
  alike: Alike,
  now = nowIso(),
): Promise<BillChange> {
  const item = await billById(db, id);
  const { txn, check } = await transactionForWrite(db, transactionId);
  const why = whyNotCharge(item, txn);
  if (why) throw badRequest(why, 'not_a_charge');
  const own = await chargesOf(db, id);
  let loose: Transaction[] = [];
  const word = merchantKey(txn.rawName)
    .split(' ')
    .reduce((longest, w) => (w.length > longest.length ? w : longest), '');
  if (alike !== 'none' && word)
    loose = await selectAll(
      db,
      transactionsTable,
      `recurring_id IS NULL AND currency = ? AND kind = 'regular' AND split_parent_id IS NULL
      AND sign(amount) = ? AND instr(lower(raw_name), ?) > 0`,
      [txn.currency, Math.sign(txn.amount), word],
      `date DESC, id DESC LIMIT ${ALIKE_MAX}`,
    );
  const change = tieCharge(item, txn, alike, [...own, ...loose], now);
  // The bill it was on goes by the charges it has left.
  const from =
    txn.recurringId && txn.recurringId !== id
      ? await selectOne(db, recurringTable, 'id = ?', [txn.recurringId])
      : null;
  if (from) change.left = billWithout(from, txn.id, await chargesOf(db, from.id));
  await guardedWrite(
    db,
    [check],
    [
      ...billWrites(db, item, change.recurring),
      ...(from && change.left ? billWrites(db, from, change.left) : []),
      ...chargeWrites(db, change.transactions),
    ],
  );
  return change;
}

/** Takes a charge off its bill. The nightly run doesn't tie it again. */
export async function untieFromBill(
  db: D1Database,
  id: Id,
  transactionId: Id,
  now = nowIso(),
): Promise<BillChange> {
  const item = await billById(db, id);
  const { txn, check } = await transactionForWrite(db, transactionId);
  // Already off it. One the nightly run has yet to tie is marked all the same.
  if (txn.recurringId === null ? isTiedByHand(txn) : txn.recurringId !== item.id)
    return { recurring: item, transactions: [txn] };
  const change = untieCharge(item, txn, await chargesOf(db, id), now);
  await guardedWrite(
    db,
    [check],
    [...billWrites(db, item, change.recurring), ...chargeWrites(db, change.transactions)],
  );
  return change;
}
