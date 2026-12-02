import { beforeEach, describe, expect, it } from 'vitest';
import { fetchBankHistory } from '@manaclaude/connectors';
import {
  backfillBankMonth,
  backfillCommitSchema,
  backfillPreviewSchema,
} from '../src/history/backfill';
import { saveCredentials } from '../src/sync/credentials';
import { activate, bank, beforeBatch, connection, NOW, policy } from './history-fixtures';
import { addTxn, allTxns, db, freshDb, testEnv } from './helpers';

const env = { ...testEnv, CREDENTIALS_SECRET: 'invented-test-key' };
const month = '2024-02';
const epoch = (date: string) => Date.parse(date + 'T00:00:00Z') / 1000;
const row = (id: string, date: string, amount = '-7.00') => ({
  id,
  posted: epoch(date),
  amount,
  description: 'Invented purchase',
});
async function setup() {
  const c = await connection();
  await db
    .prepare("UPDATE connections SET status='healthy', sync_cursor='current' WHERE id=?")
    .bind(c.id)
    .run();
  const a = await bank();
  await saveCredentials(env, c.id, { SIMPLEFIN_ACCESS_URL: 'https://u:p@provider.invalid/test' });
  await activate({
    ...policy,
    accounts: [{ accountId: a.id, mode: 'default', replacementMonths: [month] }],
  });
  return { a, c, input: { accountId: a.id, month } };
}
function simplefin(account: string, rows: ReturnType<typeof row>[], extra: object = {}) {
  return {
    now: () => new Date(NOW),
    fetch: (async (input) => {
      const url = new URL(String(input));
      expect(url.searchParams.get('account')).toBe(account);
      expect(url.searchParams.get('start-date')).toBe(String(epoch('2024-02-01')));
      expect(url.searchParams.get('end-date')).toBe(String(epoch('2024-03-01')));
      return Response.json({
        accounts: [
          { id: account, name: 'Checking', currency: 'USD', balance: '400', transactions: rows },
          { id: 'other', name: 'Other', currency: 'USD', balance: '99', transactions: rows },
        ],
        ...extra,
      });
    }) satisfies typeof fetch,
  };
}

beforeEach(freshDb);
describe('selected bank history month', () => {
  it('requires a preview token to save and accepts only calendar months', () => {
    const input = { accountId: 'example', month };
    expect(backfillCommitSchema.safeParse(input).success).toBe(false);
    expect(backfillPreviewSchema.safeParse({ ...input, month: '2024-13' }).success).toBe(false);
    const confirmed = { ...input, previewToken: 'a'.repeat(64) };
    expect(backfillCommitSchema.safeParse(confirmed).success).toBe(true);
  });
  it('only adds new posted rows and preserves the sync cursor and current balance', async () => {
    const { a, c, input } = await setup();
    await addTxn(a, { date: '2024-02-12', amount: -900, source: 'import' });
    const deps = simplefin(a.externalId!, [
      row('one', '2024-02-29'),
      row('one', '2024-02-29'),
      row('two', '2024-02-29'),
      row('overlap', '2024-02-11', '-9.00'),
      row('outside', '2024-03-01'),
      Object.assign(row('pending', '2024-02-01'), { pending: true }),
    ]);
    const p = await backfillBankMonth(env, input, deps);
    expect(p.rows).toHaveLength(3);
    expect(p.rows.find((t) => t.externalId === 'overlap')?.disposition).toBe('possible_duplicate');
    expect(await allTxns()).toHaveLength(1);
    const saved = await backfillBankMonth(env, { ...input, previewToken: p.previewToken }, deps);
    expect(saved.added).toBe(2);
    const cursor = await db
      .prepare('SELECT sync_cursor FROM connections WHERE id=?')
      .bind(c.id)
      .first('sync_cursor');
    const balance = await db
      .prepare('SELECT balance FROM accounts WHERE id=?')
      .bind(a.id)
      .first('balance');
    expect(cursor).toBe('current');
    expect(balance).toBe(a.balance);
    const replay = await backfillBankMonth(env, input, deps);
    expect(replay.rows.filter((t) => t.disposition === 'existing')).toHaveLength(2);
    const retry = { ...input, previewToken: replay.previewToken };
    const retried = await backfillBankMonth(env, retry, deps);
    expect(retried.added).toBe(0);
  });

  it('refuses a changed provider answer and a racing policy change', async () => {
    const { a, input } = await setup();
    const deps = simplefin(a.externalId!, [row('a', '2024-02-29')]);
    const p = await backfillBankMonth(env, input, deps);
    const request = { ...input, previewToken: p.previewToken };
    const changed = simplefin(a.externalId!, [row('a', '2024-02-29', '-99')]);
    await expect(backfillBankMonth(env, request, changed)).rejects.toMatchObject({
      code: 'backfill_changed',
    });
    const raced = { ...env, DB: beforeBatch(() => activate(policy)) };
    await expect(backfillBankMonth(raced, request, deps)).rejects.toMatchObject({
      code: 'history_policy_changed',
    });
    expect(await allTxns()).toHaveLength(0);
  });

  it('rejects unsupported connectors and unselected months before fetching', async () => {
    const { c, input } = await setup();
    const deps = {
      fetch: async () => {
        throw new Error('unexpected provider call');
      },
    };
    const unselected = { ...input, month: '2024-01' };
    await expect(backfillBankMonth(env, unselected, deps)).rejects.toMatchObject({
      code: 'invalid_backfill_month',
    });
    await db.prepare("UPDATE connections SET connector_id='other' WHERE id=?").bind(c.id).run();
    await expect(backfillBankMonth(env, input, deps)).rejects.toMatchObject({
      code: 'unsupported_backfill',
    });
  });

  it('distinguishes empty history from provider errors and conflicting IDs', async () => {
    const { a, input } = await setup();
    const empty = await backfillBankMonth(env, input, simplefin(a.externalId!, []));
    expect(empty.rows).toHaveLength(0);
    expect(empty.coverage).toBe('unknown');
    const error = simplefin(a.externalId!, [], { errlist: [{}] });
    const clash = simplefin(a.externalId!, [row('a', '2024-02-01'), row('a', '2024-02-02')]);
    const malformed = simplefin(a.externalId!, [row('bad', '2024-02-01', 'unreadable')]);
    for (const deps of [error, clash, malformed])
      await expect(backfillBankMonth(env, input, deps)).rejects.toMatchObject({
        name: 'ProviderDataError',
      });
  });

  it('stops a commit if the connection disconnects just before its write batch', async () => {
    const { a, c, input } = await setup();
    const deps = simplefin(a.externalId!, [row('a', '2024-02-01')]);
    const p = await backfillBankMonth(env, input, deps);
    const raced = beforeBatch(() =>
      db.prepare("UPDATE connections SET status='disconnected' WHERE id=?").bind(c.id).run(),
    );
    const request = { ...input, previewToken: p.previewToken };
    const save = backfillBankMonth({ ...env, DB: raced }, request, deps);
    await expect(save).rejects.toMatchObject({
      code: 'history_policy_changed',
    });
    expect(await allTxns()).toHaveLength(0);
  });

  it('fetches one Sophtron account without a refresh and preserves its saved sign convention', async () => {
    const c = await connection();
    const rows = await fetchBankHistory(
      {
        now: () => new Date(NOW),
        secrets: {
          SOPHTRON_USER_ID: 'test',
          SOPHTRON_ACCESS_KEY: btoa('test-key'),
          SOPHTRON_USER_INSTITUTION_ID: 'test-login',
        },
        fetch: async (url, init) => {
          if (url.endsWith('/GetUserInstitutionAccounts'))
            return Response.json([
              { AccountID: 'card', AccountName: 'Card', AccountType: 'Credit Card' },
              { AccountID: 'other', AccountName: 'Other' },
            ]);
          expect(url.endsWith('/GetTransactionsByTransactionDate')).toBe(true);
          const body = JSON.parse(init!.body!);
          expect(body.AccountID).toBe('card');
          expect(body.StartDate).toBe('2024-02-01');
          expect(body.EndDate).toBe('2024-03-01');
          return Response.json([
            { TransactionID: 'x', TransactionDate: '2024-02-29', Amount: 9, Type: 'Credit' },
          ]);
        },
      },
      {
        ...c,
        connectorId: 'sophtron',
        syncCursor: JSON.stringify({ since: '2026-11-01', liabilitySigns: { card: 'bank' } }),
      },
      { accountExternalId: 'card', start: '2024-02-01', endExclusive: '2024-03-01' },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amount).toBe(-900);
  });
});
