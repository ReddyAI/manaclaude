import type { Account, FinanceDataset, Transaction, TransferLink } from '@manaclaude/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { attachReceipt } from '../src/receipts/service';
import { getAccount, listAccounts } from '../src/services/accounts';
import { recordAtmWithdrawals, saveCashAccount, saveCashEntry } from '../src/services/cash';
import { editTransaction } from '../src/services/edits';
import { linkManually, listLinks } from '../src/services/links';
import { runTransferMatcher } from '../src/services/matcher';
import { getTransaction } from '../src/services/transactions';
import { addAccount, addTxn, allTxns, db, freshDb, spending } from './helpers';
import { beforeBatch } from './history-fixtures';
import { client } from './worker';

beforeEach(freshDb);
const date = '2026-10-31';
const now = () => new Date(date + 'T23:59:00Z');
const { api } = client({ now });
const path = (id: string) => '/v1/transactions/' + id;
const wallet = {
  currency: 'USD',
  balance: 1000,
  name: 'Pocket',
  isDefault: true,
  idempotencyKey: 'key_1',
};
const entry = { currency: 'USD', amount: -200, idempotencyKey: 'key_1' };
const patch = (id: string, changes: object) =>
  api<{ transaction: Transaction }>('PATCH', path(id), changes);
const dataset = async () => (await api<FinanceDataset>('GET', '/v1/dataset')).body;

describe('cash routing and ATM deposits', () => {
  it('does not send quick-add or ATM money to a hidden default wallet', async () => {
    const checking = await addAccount({ type: 'checking' });
    const hidden = await addAccount({ type: 'cash', hidden: true, isDefaultCash: true });
    const visible = await addAccount({ type: 'cash' });
    const saved = await saveCashEntry(db, entry, now);
    expect(saved.value.accountId).toBe(visible.id);
    await addTxn(checking, { amount: -5000, date, rawName: 'ATM withdrawal' });
    await addTxn(checking, { amount: -9000, date, rawName: 'ATM withdrawal', excluded: true });
    expect(await recordAtmWithdrawals(db)).toBe(1);
    expect((await getAccount(db, hidden.id)).balance).toBe(0);
    expect((await getAccount(db, visible.id)).balance).toBe(4800);
  });

  it('rolls back the deposit and first wallet if linking fails, then retries once', async () => {
    const checking = await addAccount({ type: 'checking' });
    await addTxn(checking, { amount: -5000, date, rawName: 'ATM withdrawal' });
    await db
      .prepare(
        "CREATE TRIGGER fail_atm BEFORE INSERT ON transfer_links BEGIN SELECT RAISE(ABORT,'injected'); END",
      )
      .run();
    try {
      await expect(recordAtmWithdrawals(db)).rejects.toThrow(/injected/);
    } finally {
      await db.prepare('DROP TRIGGER fail_atm').run();
    }
    expect(await allTxns()).toHaveLength(1);
    expect(await listAccounts(db)).toHaveLength(1);
    expect(await recordAtmWithdrawals(db)).toBe(1);
    expect(await recordAtmWithdrawals(db)).toBe(0);
    expect((await listAccounts(db)).find((a) => a.type === 'cash')?.balance).toBe(5000);
  });

  it('does not manufacture cash if the withdrawal disappears during matching', async () => {
    const checking = await addAccount({ type: 'checking' });
    const cash = await addAccount({ type: 'cash' });
    const out = await addTxn(checking, { amount: -5000, date, rawName: 'ATM withdrawal' });
    const raced = beforeBatch(() =>
      db.prepare('DELETE FROM transactions WHERE id=?').bind(out.id).run(),
    );
    await expect(recordAtmWithdrawals(raced)).rejects.toMatchObject({ status: 409 });
    expect((await getAccount(db, cash.id)).balance).toBe(0);
    expect(await allTxns()).toHaveLength(0);
  });
});

describe('cash creation retries', () => {
  it('scopes keys by operation, replays the saved subject and detects changed inputs', async () => {
    const first = await api<{ account: Account }>('POST', '/v1/accounts/cash', wallet);
    expect(first).toMatchObject({ status: 201, body: { replayed: false } });
    const t = await api<{ transaction: Transaction }>('POST', '/v1/cash', entry);
    expect(t).toMatchObject({
      status: 201,
      body: { replayed: false, transaction: { date, accountId: first.body.account.id } },
    });
    expect(await api('POST', '/v1/accounts/cash', { ...wallet, name: ' Pocket ' })).toMatchObject({
      status: 200,
      body: { replayed: true, account: { id: first.body.account.id, balance: 800 } },
    });
    for (const [route, body] of [
      ['/v1/accounts/cash', { ...wallet, balance: 200 }],
      ['/v1/cash', { ...entry, amount: 200 }],
    ] as const) {
      expect(await api('POST', route, body)).toMatchObject({
        status: 409,
        body: { error: 'idempotency_conflict' },
      });
      expect((await api('POST', route, { ...body, idempotencyKey: 'invalid key' })).status).toBe(
        400,
      );
    }
    await patch(t.body.transaction.id, { amount: -300 });
    await saveCashAccount(db, { ...wallet, idempotencyKey: 'second', name: 'Other' });
    const tomorrow = client({ now: () => new Date('2026-11-01T00:01:00Z') });
    expect(await tomorrow.api('POST', '/v1/cash', entry)).toMatchObject({
      status: 200,
      body: {
        replayed: true,
        transaction: {
          id: t.body.transaction.id,
          date,
          amount: -300,
          accountId: first.body.account.id,
        },
      },
    });
    expect(await allTxns()).toHaveLength(1);
    expect((await getAccount(db, first.body.account.id)).balance).toBe(700);
  });

  it('commits each overlapping request once, including the first automatic wallet', async () => {
    const raced = beforeBatch(() => saveCashEntry(db, entry, now));
    expect(await saveCashEntry(raced, entry, now)).toMatchObject({ replayed: true });
    expect(await listAccounts(db)).toMatchObject([{ balance: -200 }]);
    expect(await allTxns()).toHaveLength(1);
    const other = beforeBatch(() => saveCashAccount(db, wallet, now));
    expect(await saveCashAccount(other, wallet, now)).toMatchObject({ replayed: true });
    expect(await listAccounts(db)).toHaveLength(2);
    expect((await listAccounts(db)).filter((a) => a.isDefaultCash)).toMatchObject([
      { name: 'Pocket' },
    ]);
  });

  it('allows distinct equal purchases and keeps the original unkeyed response', async () => {
    for (const idempotencyKey of ['a', 'b', undefined, undefined]) {
      const result = await api('POST', '/v1/cash', { ...entry, idempotencyKey });
      expect(result.status).toBe(201);
      if (!idempotencyKey) expect(Object.keys(result.body as object)).toEqual(['transaction']);
    }
    expect(await allTxns()).toHaveLength(4);
    expect(await listAccounts(db)).toMatchObject([{ balance: -800 }]);
  });

  it('never recreates an intentionally deleted entry or wallet', async () => {
    const { value: a } = await saveCashAccount(db, wallet, now);
    const { value: t } = await saveCashEntry(db, entry, now);
    expect((await api('DELETE', path(t.id))).status).toBe(200);
    const url = '/v1/accounts/' + a.id;
    const { body } = await api<{ previewToken: string }>('GET', url + '/deletion-preview');
    expect((await api('DELETE', url, { previewToken: body.previewToken })).status).toBe(200);
    for (const [route, input] of [
      ['/v1/cash', entry],
      ['/v1/accounts/cash', wallet],
    ] as const)
      expect(await api('POST', route, input)).toMatchObject({
        status: 409,
        body: { error: 'cash_record_missing' },
      });
    expect(await listAccounts(db)).toEqual([]);
    expect(await allTxns()).toEqual([]);
  });

  it('rolls back the key, first wallet and transaction together on a failed write', async () => {
    await db
      .prepare(
        "CREATE TRIGGER fail_entry BEFORE INSERT ON cash_entry_effects BEGIN SELECT RAISE(ABORT, 'injected'); END",
      )
      .run();
    try {
      await expect(saveCashEntry(db, entry, now)).rejects.toThrow(/injected/);
    } finally {
      await db.prepare('DROP TRIGGER fail_entry').run();
    }
    expect(await listAccounts(db)).toEqual([]);
    expect(await allTxns()).toEqual([]);
    expect((await saveCashEntry(db, entry, now)).replayed).toBe(false);
  });
});

describe('cash amount corrections', () => {
  it('uses the recorded impact, handles a sign change and reverses the latest effect once', async () => {
    const { value: t } = await saveCashEntry(db, entry, now);
    await db.prepare('UPDATE transactions SET amount = -400 WHERE id = ?').bind(t.id).run();
    for (const amount of [100, 100, -50]) {
      expect(await patch(t.id, { amount })).toMatchObject({
        status: 200,
        body: { transaction: { amount, originalAmount: amount } },
      });
      expect((await getAccount(db, t.accountId)).balance).toBe(amount);
    }
    expect((await api('DELETE', path(t.id))).body).toMatchObject({
      reversedBalanceAmount: -50,
      account: { balance: 0 },
    });
  });

  it('does not move balances for imported, connected, ATM or non-cash transactions', async () => {
    const cash = await addAccount({ type: 'cash', balance: 500 });
    const bank = await addAccount({ type: 'checking', balance: 500 });
    for (const t of [
      await addTxn(cash, { date, amount: -100, source: 'import' }),
      await addTxn(cash, { date, amount: -100, connectionId: 'connection' }),
      await addTxn(cash, { date, amount: 100, externalId: 'atm:example' }),
      await addTxn(bank, { date, amount: -100 }),
    ])
      expect((await patch(t.id, { amount: 200 })).status).toBe(200);
    expect((await listAccounts(db)).map((a) => a.balance)).toEqual([500, 500]);
  });

  it('refuses ambiguous legacy entries and overflow without any partial edits', async () => {
    const a = await addAccount({ type: 'cash', balance: Number.MAX_SAFE_INTEGER - 1 });
    const t = await addTxn(a, { date, amount: -100, userEditedFields: ['amount'] });
    expect((await patch(t.id, { amount: 50 })).body).toMatchObject({
      error: 'cash_balance_unknown',
    });
    const fresh = await saveCashEntry(db, { ...entry, accountId: a.id }, now);
    expect((await patch(fresh.value.id, { amount: 2, notes: 'Do not commit' })).body).toMatchObject(
      { error: 'cash_balance_overflow' },
    );
    expect(await getTransaction(db, fresh.value.id)).toMatchObject({ amount: -200, notes: null });
    expect((await getAccount(db, a.id)).balance).toBe(Number.MAX_SAFE_INTEGER - 201);
  });

  it('refuses stale wallet reads and leaves the winning balance and effect intact', async () => {
    const { value: t } = await saveCashEntry(db, entry, now);
    const raced = beforeBatch(() => saveCashEntry(db, { ...entry, idempotencyKey: 'other' }, now));
    await expect(editTransaction(raced, t.id, { amount: -75 })).rejects.toMatchObject({
      code: 'account_changed',
    });
    expect((await getTransaction(db, t.id))?.amount).toBe(-200);
    expect((await getAccount(db, t.accountId)).balance).toBe(-400);
    expect((await api('DELETE', path(t.id))).body).toMatchObject({
      reversedBalanceAmount: -200,
      account: { balance: -200 },
    });
  });
});

describe('transaction validation', () => {
  it('checks real calendar dates, the UTC cutoff, amounts and tag IDs before saving', async () => {
    const t = await addTxn(await addAccount({ type: 'checking' }), { date, amount: -200 });
    for (const invalid of ['2025-02-29', '2026-04-31', '2026-11-01', '2026-00-25']) {
      expect((await api('POST', '/v1/cash', { ...entry, date: invalid })).status).toBe(400);
      expect((await patch(t.id, { date: invalid })).status).toBe(400);
    }
    expect(await listAccounts(db)).toHaveLength(1);
    expect((await patch(t.id, { amount: 0 })).status).toBe(400);
    expect((await patch(t.id, { tagIds: ['tag_tax', 'absent'], notes: 'Bad' })).status).toBe(400);
    expect(await getTransaction(db, t.id)).toEqual(t);
    expect((await patch(t.id, { date: '2024-02-29', tagIds: ['tag_tax'] })).status).toBe(200);
    expect((await patch(t.id, { date, tagIds: [] })).status).toBe(200);
    expect((await api('POST', '/v1/cash', { ...entry, date })).status).toBe(201);
  });

  it('guards tag references when a concurrent deletion wins', async () => {
    const t = await addTxn(await addAccount({ type: 'checking' }), { date, amount: -200 });
    const raced = beforeBatch(() => db.prepare("DELETE FROM tags WHERE id = 'tag_tax'").run());
    await expect(
      editTransaction(raced, t.id, { tagIds: ['tag_tax'], notes: 'Bad' }),
    ).rejects.toMatchObject({ code: 'account_changed' });
    expect(await getTransaction(db, t.id)).toEqual(t);
  });

  it('releases a photo when undoing a split and allows a fresh split with the same key', async () => {
    const { value: t } = await saveCashEntry(db, entry, now);
    const endpoint = path(t.id) + '/split';
    const split = () =>
      api<{ children: Transaction[] }>('POST', endpoint, {
        idempotencyKey: 'undo-split',
        lines: [
          { amount: -100, categoryId: null },
          { amount: -100, categoryId: null },
        ],
      });
    const first = (await split()).body.children[0]!;
    await db
      .prepare(
        "INSERT INTO receipts (id,r2_key,status,created_at,updated_at) VALUES ('photo','sample','needs_review',?,?)",
      )
      .bind(first.createdAt, first.updatedAt)
      .run();
    await attachReceipt(db, 'photo', first.id);
    expect((await api('DELETE', endpoint)).status).toBe(200);
    expect(
      await db
        .prepare("SELECT status, matched_transaction_id FROM receipts WHERE id='photo'")
        .first(),
    ).toEqual({ status: 'needs_review', matched_transaction_id: null });
    const next = await split();
    expect(next.status).toBe(201);
    const second = next.body.children[0]!;
    expect(second.id).not.toBe(first.id);
    expect((await attachReceipt(db, 'photo', second.id)).matchedTransactionId).toBe(second.id);
  });

  it('validates split tags, locks the whole, and lets the parts carry their own details', async () => {
    const { value: t } = await saveCashEntry(db, entry, now);
    const other = await addTxn(await addAccount({ type: 'checking' }), { date, amount: 100 });
    const split = (id: string, tag: string) =>
      api<{ children: Transaction[] }>('POST', path(id) + '/split', {
        idempotencyKey: 'split1',
        lines: [
          { amount: -100, categoryId: null, tagIds: [tag] },
          { amount: -100, categoryId: null },
        ],
      });
    expect((await split(t.id, 'absent')).status).toBe(400);
    expect(await allTxns()).toHaveLength(2);
    const res = await split(t.id, 'tag_tax');
    expect(res.status).toBe(201);
    expect((await split(other.id, 'tag_tax')).status).toBe(409);
    const child = res.body.children[0]!;
    expect(child.tagIds).toEqual(['tag_tax']);
    for (const change of [
      { amount: -100 },
      { categoryId: 'cat_gifts' },
      { kind: 'transfer' },
      { date: '2026-09-01' },
      { excluded: true },
      { tagIds: [] },
    ])
      expect((await patch(t.id, change)).status).toBe(400);
    expect((await api('POST', path(t.id) + '/category', { categoryId: null })).status).toBe(400);
    expect((await patch(t.id, { name: 'Split', notes: 'Two parts' })).status).toBe(200);
    expect((await patch(child.id, { amount: -50 })).status).toBe(400);
    expect((await patch(child.id, { categoryId: 'cat_gifts', tagIds: [] })).status).toBe(200);
    for (const id of [t.id, child.id])
      expect((await api('POST', path(id) + '/link', { otherTransactionId: other.id })).status).toBe(
        400,
      );
    expect(await runTransferMatcher(db)).toEqual({ linked: 0, suggested: 0 });
    expect((await getAccount(db, t.accountId)).balance).toBe(-200);
  });
});

async function pair(type: Account['type'] = 'savings') {
  const out = await addTxn(await addAccount({ type: 'checking' }), {
    date,
    amount: -500,
    rawName: 'Payment',
    userEditedFields: ['name'],
  });
  const into = await addTxn(await addAccount({ type }), {
    date,
    amount: 500,
    rawName: 'Payment',
    categoryId: 'cat_transfer',
  });
  return { out, into };
}

describe('confirmed transfer reloads', () => {
  it.each([
    ['credit_card', 'card_payment'],
    ['loan', 'loan_payment'],
    ['brokerage', 'investment_contribution'],
    ['cash', 'transfer'],
    ['savings', 'transfer'],
  ] as const)(
    'saves both sides of a manual link to %s and returns them to review on unlink',
    async (type, kind) => {
      const { out, into } = await pair(type);
      const manual = () =>
        api<{ link: TransferLink }>('POST', path(out.id) + '/link', {
          otherTransactionId: into.id,
        });
      const {
        body: { link },
      } = await manual();
      expect(link).toMatchObject({
        kind: type === 'cash' ? 'atm_withdrawal' : kind,
        status: 'confirmed',
        matchedBy: 'user',
      });
      const fresh = await dataset();
      expect(fresh.transactions).toHaveLength(2);
      for (const side of fresh.transactions) {
        expect(side).toMatchObject({
          transferLinkId: link.id,
          kind,
          reviewed: true,
          reviewedAt: link.updatedAt,
        });
        expect(side.userEditedFields).toContain('kind');
      }
      expect(fresh.transactions.find((t) => t.id === out.id)?.userEditedFields).toContain('name');
      expect((await spending(date, date)).spending).toBe(0);
      expect((await patch(out.id, { kind: 'regular' })).status).toBe(400);
      expect((await patch(into.id, { amount: 600 })).status).toBe(400);
      expect((await api('POST', path(into.id) + '/unlink')).status).toBe(200);
      for (const side of (await dataset()).transactions)
        expect(side).toMatchObject({
          transferLinkId: null,
          kind: 'regular',
          categoryId: null,
          reviewed: false,
          reviewedAt: null,
        });
      expect((await spending(date, date)).spending).toBe(500);
      expect((await patch(out.id, { amount: -600 })).status).toBe(200);
      expect((await manual()).body.link).toMatchObject({
        id: link.id,
        outAmount: 600,
        status: 'confirmed',
      });
    },
  );

  it.each(['auto', 'suggested'] as const)(
    'persists confirmation of an %s match across reloads and retries',
    async (status) => {
      const { out, into } = await pair('credit_card');
      if (status === 'suggested')
        await addTxn(await addAccount({ type: 'savings' }), { date, amount: 500 });
      await runTransferMatcher(db);
      const link = (await listLinks(db, status)).find((l) => l.inTransactionId === into.id)!;
      const confirm = () => api('POST', '/v1/transfer-links/' + link.id + '/confirm');
      const saved = await confirm();
      expect(saved).toMatchObject({
        status: 200,
        body: { link: { status: 'confirmed', matchedBy: 'user' } },
      });
      expect((await confirm()).body).toEqual(saved.body);
      const reloaded = await dataset();
      expect(reloaded.transferLinks).toHaveLength(1);
      for (const t of [out, into])
        expect(reloaded.transactions.find((x) => x.id === t.id)).toMatchObject({
          kind: 'card_payment',
          transferLinkId: link.id,
          reviewed: true,
        });
    },
  );

  it('leaves transactions untouched when a suggestion is declined and removes stale suggestions after an amount edit', async () => {
    const { out } = await pair();
    await addTxn(await addAccount({ type: 'savings' }), { date, amount: 500 });
    await runTransferMatcher(db);
    const [first, second] = await listLinks(db, 'suggested');
    const before = await allTxns();
    expect((await api('POST', '/v1/transfer-links/' + first!.id + '/reject')).status).toBe(200);
    expect(await allTxns()).toEqual(before);
    await patch(out.id, { amount: -600 });
    expect((await api('POST', '/v1/transfer-links/' + second!.id + '/confirm')).status).toBe(404);
    expect(await listLinks(db, 'confirmed')).toHaveLength(0);
  });

  it('refuses a stale manual match without leaving a link behind', async () => {
    const { out, into } = await pair();
    const raced = beforeBatch(() => editTransaction(db, out.id, { amount: -600 }));
    await expect(linkManually(raced, out.id, into.id)).rejects.toMatchObject({ status: 409 });
    expect(await listLinks(db)).toEqual([]);
    expect((await allTxns()).every((t) => t.transferLinkId === null)).toBe(true);
  });

  it('restores the earlier kinds on an implicit link removal during sync or import undo', async () => {
    const { out, into } = await pair('credit_card');
    await patch(into.id, { kind: 'transfer' });
    const link = await linkManually(db, out.id, into.id);
    await db
      .prepare('UPDATE transactions SET transfer_link_id = NULL WHERE transfer_link_id = ?')
      .bind(link.id)
      .run();
    expect((await getTransaction(db, out.id))?.kind).toBe('regular');
    expect((await getTransaction(db, into.id))?.kind).toBe('transfer');
  });
});
