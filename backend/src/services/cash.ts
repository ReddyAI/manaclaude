import type { Account, CurrencyCode, Id, LocalDate, Transaction } from '@manaclaude/shared';
import { bulkInsertSpecs, toStatement } from '../db/bulk';
import { insertStatement, selectAll } from '../db/table';
import { accountsTable, transactionsTable, transferLinksTable } from '../db/tables';
import { linkFromCandidate, linkIdsSpec } from './matcher';
import { badRequest, conflict } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { getTransaction, makeTransaction } from './transactions';
import { accountForWrite, guardedWrite } from './account-writes';
import { NOT_A_DEBT } from './accounts';
import { cashRequest } from './cash-requests';
import { tagChecks, validateTransactionDate } from './transaction-validation';

interface CashWallet {
  currency: CurrencyCode;
  name: string;
  balance?: number;
  isDefault?: boolean;
  idempotencyKey?: string;
}

const walletQuery = (
  currency: string,
) => `SELECT id FROM accounts WHERE type = 'cash' AND hidden = 0 AND currency = ${currency}
  AND connection_id IS NULL AND external_id IS NULL ORDER BY is_default_cash DESC, created_at, id LIMIT 1`;
const defaultWalletSql = walletQuery('?1');

function newWallet(input: CashWallet, now: string): Account {
  if (!/^[A-Z]{3}$/.test(input.currency)) throw badRequest('Currency must be a 3-letter code.');
  return {
    id: newId('acc'),
    name: input.name.trim(),
    institutionName: null,
    type: 'cash',
    subtype: null,
    currency: input.currency,
    balance: input.balance ?? 0,
    balanceAsOf: now,
    availableBalance: null,
    creditLimit: null,
    mask: null,
    connectionId: null,
    externalId: null,
    includeInNetWorth: true,
    hidden: false,
    isDefaultCash: input.isDefault ?? false,
    ...NOT_A_DEBT,
    openedOn: now.slice(0, 10),
    createdAt: now,
    updatedAt: now,
  };
}

export async function saveCashAccount(db: D1Database, input: CashWallet, clock = () => new Date()) {
  const account = newWallet(input, nowIso(clock()));
  const { name, currency, balance, isDefaultCash } = account;
  return cashRequest(
    db,
    'account',
    input.idempotencyKey,
    { name, currency, balance, isDefaultCash },
    async (id) => (await accountForWrite(db, id))?.account ?? null,
    async (record) => {
      const writes = record(account.id);
      if (isDefaultCash)
        writes.push(
          db
            .prepare(
              `UPDATE accounts SET is_default_cash = 0, updated_at = ?
          WHERE type = 'cash' AND currency = ? AND is_default_cash = 1`,
            )
            .bind(account.createdAt, currency),
        );
      await db.batch([...writes, insertStatement(db, accountsTable, account)]);
      return account;
    },
  );
}

export async function createCashAccount(db: D1Database, input: CashWallet): Promise<Account> {
  return (await saveCashAccount(db, input)).value;
}

export interface CashEntry {
  /** Signed minor units: negative for spending (the usual case). */
  amount: number;
  currency: CurrencyCode;
  categoryId?: Id | null;
  name?: string;
  date?: LocalDate;
  idempotencyKey?: string;
  notes?: string | null;
  accountId?: Id;
  /** For cash that is on someone's account: a transfer, with that person's tag. */
  kind?: Transaction['kind'];
  tagIds?: Id[];
}

export async function addCashTransaction(db: D1Database, entry: CashEntry): Promise<Transaction> {
  return (await saveCashEntry(db, entry)).value;
}

/** Quick-add, its effect and any first wallet are one atomic write. */
export async function saveCashEntry(db: D1Database, entry: CashEntry, clock = () => new Date()) {
  if (!Number.isSafeInteger(entry.amount) || entry.amount === 0)
    throw badRequest('Amount must be a non-zero whole number of minor units.');
  const timestamp = clock();
  const today = nowIso(timestamp).slice(0, 10);
  const date = entry.date ?? today;
  validateTransactionDate(date, today);
  // Hash the requested destination and date, not a default that can change on retry.
  const details = {
    accountId: entry.accountId ?? null,
    currency: entry.currency,
    amount: entry.amount,
    date: entry.date ?? null,
    name: entry.name?.trim() || 'Cash',
    categoryId: entry.categoryId ?? null,
    notes: entry.notes ?? null,
    // Only when given, so that a key used before these existed still matches.
    ...(entry.kind ? { kind: entry.kind } : {}),
    ...(entry.tagIds ? { tagIds: entry.tagIds } : {}),
  };
  return cashRequest(
    db,
    'entry',
    entry.idempotencyKey,
    details,
    (id) => getTransaction(db, id),
    async (record) => {
      const checks = await tagChecks(db, entry.tagIds ?? []);
      let account: Account;
      let known = true;
      const writes: D1PreparedStatement[] = [];
      const currency = entry.currency;
      const target =
        entry.accountId ?? (await db.prepare(defaultWalletSql).bind(currency).first<string>('id'));
      if (!entry.accountId) {
        checks.push({
          sql: `SELECT COALESCE((${defaultWalletSql}), '')`,
          id: currency,
          state: target ?? '',
        });
      }
      if (target !== null) {
        const snapshot = await accountForWrite(db, target);
        if (!snapshot || snapshot.account.type !== 'cash')
          throw badRequest('That is not a cash account.');
        const current = snapshot.account;
        if (current.currency !== currency)
          throw badRequest('The cash account uses another currency.');
        if (current.hidden || current.connectionId || current.externalId)
          throw conflict('Cash account changed. Reload and try again.', 'account_changed');
        known = current.manualBalance?.currentKnown !== false;
        account = current;
        checks.push(snapshot.check);
      } else {
        account = newWallet(
          { currency, name: `Cash (${currency})`, isDefault: true },
          nowIso(timestamp),
        );
        writes.push(insertStatement(db, accountsTable, account));
      }
      if (known && !Number.isSafeInteger(account.balance + entry.amount))
        throw badRequest('This entry would exceed the safe balance range.');
      const now = nowIso(
        new Date(Math.max(timestamp.getTime(), Date.parse(account.updatedAt) + 1)),
      );
      const txn = makeTransaction(
        {
          accountId: account.id,
          date,
          amount: entry.amount,
          currency,
          rawName: details.name,
          categoryId: details.categoryId,
          categorySource: entry.categoryId ? 'user' : null,
          notes: entry.notes ?? null,
          ...(entry.kind ? { kind: entry.kind } : {}),
          ...(entry.tagIds ? { tagIds: entry.tagIds } : {}),
          source: 'manual',
          reviewed: true,
          reviewedAt: now,
          userEditedFields: [
            ...(entry.categoryId ? (['categoryId'] as const) : []),
            ...(entry.kind ? (['kind'] as const) : []),
            ...(entry.tagIds ? (['tagIds'] as const) : []),
          ],
        },
        now,
      );
      await guardedWrite(db, checks, [
        ...record(txn.id),
        ...writes,
        insertStatement(db, transactionsTable, txn),
        db
          .prepare(
            `INSERT INTO cash_entry_effects (transaction_id, account_id, amount, generation)
          VALUES (?1, ?2, ?3, COALESCE((SELECT cash_generation FROM manual_balance_overrides WHERE account_id = ?2), 0))`,
          )
          .bind(txn.id, account.id, known ? entry.amount : 0),
        db
          .prepare(
            'UPDATE accounts SET balance = balance + ?, balance_as_of = ?, updated_at = ? WHERE id = ?',
          )
          .bind(known ? entry.amount : 0, known ? now : account.balanceAsOf, now, account.id),
      ]);
      return txn;
    },
  );
}

const ATM = /\b(atm|cash withdrawal|cash wdl|atw|nwd)\b/i;

/**
 * ATM withdrawals become transfers into cash: for each unlinked ATM debit
 * outside a cash account, add the matching deposit to the default cash account
 * in that currency (once; keyed by the withdrawal id) and link the pair.
 *
 * Write the withdrawal's cash effect, matching deposit and link in the same
 * batch, including the first wallet if needed.
 */
export async function recordAtmWithdrawals(
  db: D1Database,
  transactions?: Transaction[],
  opts: { accountIds?: readonly Id[] } = {},
): Promise<number> {
  let pool = transactions;
  if (!pool) {
    const scoped = opts.accountIds && opts.accountIds.length > 0;
    if (opts.accountIds && !scoped) return 0;
    pool = await selectAll(
      db,
      transactionsTable,
      `amount < 0 AND transfer_link_id IS NULL AND is_split_parent = 0 AND pending = 0${
        scoped ? ' AND account_id IN (SELECT value FROM json_each(?))' : ''
      }`,
      scoped ? [JSON.stringify(opts.accountIds)] : [],
    );
  }
  const candidates = pool.filter(
    (t) =>
      t.amount < 0 &&
      !t.transferLinkId &&
      !t.pending &&
      !t.excluded &&
      !t.isSplitParent &&
      !t.splitParentId &&
      ATM.test(t.rawName),
  );
  if (candidates.length === 0) return 0;
  const accounts = new Map((await selectAll(db, accountsTable)).map((a) => [a.id, a]));
  const eligible = candidates.filter((out) => {
    const source = accounts.get(out.accountId);
    return source && source.type !== 'cash' && source.type !== 'credit_card';
  });
  if (eligible.length === 0) return 0;

  // One default cash account per currency (created on first use).
  const now = nowIso();
  const cashByCurrency = new Map<CurrencyCode, Account>();
  for (const currency of new Set(eligible.map((t) => t.currency))) {
    const all = [...accounts.values()]
      .filter(
        (a) =>
          a.type === 'cash' &&
          !a.hidden &&
          a.currency === currency &&
          !a.connectionId &&
          !a.externalId,
      )
      .sort(
        (a, b) =>
          Number(b.isDefaultCash) - Number(a.isDefaultCash) ||
          (a.createdAt < b.createdAt
            ? -1
            : a.createdAt > b.createdAt
              ? 1
              : a.id < b.id
                ? -1
                : a.id > b.id
                  ? 1
                  : 0),
      );
    const cash =
      all.find((a) => a.isDefaultCash) ??
      all[0] ??
      newWallet({ currency, name: `Cash (${currency})`, isDefault: true }, now);
    cashByCurrency.set(currency, cash);
  }

  // Skip a withdrawal when its cash side was typed in by hand (same amount within 5 days), each hand entry used once.
  const cashIds = [...cashByCurrency.values()].map((a) => a.id);
  const handEntries = await selectAll(
    db,
    transactionsTable,
    `(account_id IN (SELECT value FROM json_each(?)) AND transfer_link_id IS NULL AND amount > 0
      AND excluded = 0 AND pending = 0 AND is_split_parent = 0 AND split_parent_id IS NULL)
      OR (source = 'manual' AND external_id IN (SELECT 'atm:' || value FROM json_each(?)))`,
    [JSON.stringify(cashIds), JSON.stringify(eligible.map((t) => t.id))],
  );
  const used = new Set<Id>();
  const days = (a: string, b: string) =>
    Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
  const alreadyMade = new Set(handEntries.map((t) => t.externalId));
  const pairs: { out: Transaction; deposit: Transaction; cash: Account }[] = [];
  for (const out of eligible) {
    const cash = cashByCurrency.get(out.currency)!;
    if (alreadyMade.has('atm:' + out.id)) continue;
    const manual = handEntries.find(
      (h) =>
        !used.has(h.id) &&
        h.accountId === cash.id &&
        h.amount === -out.amount &&
        !h.externalId?.startsWith('atm:') &&
        days(h.date, out.date) <= 5,
    );
    if (manual) {
      used.add(manual.id);
      continue;
    }
    const deposit = makeTransaction(
      {
        accountId: cash.id,
        date: out.date,
        amount: -out.amount,
        currency: out.currency,
        rawName: 'ATM cash',
        kind: 'transfer',
        source: 'manual',
        externalId: `atm:${out.id}`,
      },
      now,
    );
    pairs.push({ out, deposit, cash });
  }
  if (pairs.length === 0) return 0;

  const links = pairs.map((p) =>
    linkFromCandidate(
      { out: p.out, in: p.deposit, kind: 'atm_withdrawal', score: 1, impliedRate: 1 },
      'auto',
      'matcher',
      now,
    ),
  );
  // Recheck each debit and the chosen wallet in the writing batch, including
  // a concurrent request creating a first wallet or changing the default.
  const check = {
    sql: `SELECT count(*) || '' FROM json_each(?1) j JOIN transactions t
      ON t.id = json_extract(j.value,'$[0]')
      WHERE t.amount = json_extract(j.value,'$[1]') AND t.currency = json_extract(j.value,'$[2]')
        AND t.date = json_extract(j.value,'$[3]') AND t.updated_at = json_extract(j.value,'$[4]')
        AND t.transfer_link_id IS NULL AND t.pending = 0 AND t.excluded = 0
        AND t.split_parent_id IS NULL AND t.is_split_parent = 0
        AND (${walletQuery('t.currency')}) IS json_extract(j.value,'$[5]')`,
    id: JSON.stringify(
      pairs.map(({ out, cash }) => [
        out.id,
        out.amount,
        out.currency,
        out.date,
        out.updatedAt,
        accounts.has(cash.id) ? cash.id : null,
      ]),
    ),
    state: String(pairs.length),
  };
  const newWallets = [...cashByCurrency.values()].filter((a) => !accounts.has(a.id));
  const ids = JSON.stringify(pairs.map((p) => p.deposit.id));
  const writes = [
    ...bulkInsertSpecs(accountsTable, newWallets),
    ...bulkInsertSpecs(
      transactionsTable,
      pairs.map((p) => p.deposit),
    ),
    ...bulkInsertSpecs(transferLinksTable, links),
    linkIdsSpec(links, now),
  ].map((s) => toStatement(db, s));
  // A later explicit balance retires these effects, just as for quick-add.
  writes.push(
    db
      .prepare(
        `INSERT INTO cash_entry_effects(transaction_id,account_id,amount,generation)
      SELECT t.id,t.account_id,CASE WHEN b.current_balance_known=0 THEN 0 ELSE t.amount END,
        COALESCE(b.cash_generation,0) FROM transactions t
      LEFT JOIN manual_balance_overrides b ON b.account_id=t.account_id
      WHERE t.id IN (SELECT value FROM json_each(?))`,
      )
      .bind(ids),
    db
      .prepare(
        `UPDATE accounts SET balance=CASE WHEN balance + d.delta BETWEEN -9007199254740991 AND 9007199254740991
        THEN balance + d.delta ELSE NULL END,
        updated_at=?1, balance_as_of=CASE WHEN d.delta=0 THEN balance_as_of ELSE ?1 END
      FROM (SELECT account_id,sum(amount) AS delta FROM cash_entry_effects
        WHERE transaction_id IN (SELECT value FROM json_each(?2)) GROUP BY account_id) d
      WHERE accounts.id=d.account_id`,
      )
      .bind(now, ids),
  );
  await guardedWrite(db, [check], writes);
  return links.length;
}
