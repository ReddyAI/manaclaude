import { beforeEach, describe, expect, it } from 'vitest';
import { previewHistoryPolicy, saveHistoryPolicy } from '../src/history/service';
import { readPolicy } from '../src/history/store';
import { commitImport, previewImport, undoImport } from '../src/imports/service';
import { activate, bank, beforeBatch, policy, NOW } from './history-fixtures';
import { addAccount, addTxn, allTxns, db, file, freshDb, testEnv } from './helpers';
import splitQif from './fixtures/imports/card-with-splits.qif?raw';

/**
 * Bank statements (CSV here; OFX, QIF and PDF take the same path) imported into
 * a connected bank account under History sources: rows on dates Monefy owns are
 * left out like a bank sync leaves them out; rows on dates the bank owns are
 * kept. Invented data only. The saved policy: the bank owns from 2024-04-15 and
 * all of February 2024.
 */

beforeEach(freshDb);

const statement = (rows: string[]) =>
  file(['Date,Description,Amount', ...rows].join('\n'), 'invented-statement.csv');

const ROWS = [
  '2024-01-31,Invented grocer,-5.00',
  '2024-02-10,Invented pharmacy,-6.00',
  '2024-04-14,Invented cafe,-7.00',
  '2024-04-15,Invented books,-8.00',
  '2024-04-20,Invented refund,9.00',
];

async function governed() {
  const a = await bank();
  await activate({
    ...policy,
    accounts: [{ accountId: a.id, mode: 'default', replacementMonths: ['2024-02'] }],
  });
  return a;
}

describe('bank statements under History sources', () => {
  it('leaves out rows on Monefy dates, keeps bank dates, and says so', async () => {
    const a = await governed();
    const p = await previewImport(testEnv, { ...statement(ROWS), format: 'csv', accountId: a.id });
    expect(p.rows.map((r) => r.date)).toEqual(['2024-02-10', '2024-04-15', '2024-04-20']);
    expect(p.historyPolicy).toMatchObject({
      version: 1,
      excludedCount: 2,
      excludedTotals: [{ accountId: a.id, currency: 'USD', count: 2, inflow: 0, outflow: 1200 }],
    });
    expect(p.historyPolicy?.excludedRows.map((r) => [r.date, r.exclusionReason])).toEqual([
      ['2024-01-31', 'monefy_period'],
      ['2024-04-14', 'monefy_period'],
    ]);
    expect(p.warnings.join(' ')).toMatch(/statement rows on dates Monefy owns/);
    expect(p.sourceFormat).toBeUndefined();

    const saved = await commitImport(testEnv, p.importId);
    expect(saved).toMatchObject({ added: 3, skipped: 2, policyExcluded: 2 });
    expect((await allTxns()).map((t) => [t.date, t.amount]).sort()).toEqual([
      ['2024-02-10', -600],
      ['2024-04-15', -800],
      ['2024-04-20', 900],
    ]);
  });

  it('keeps every row when no policy is saved, and for accounts no policy governs', async () => {
    const a = await bank();
    const before = await previewImport(testEnv, {
      ...statement(ROWS),
      format: 'csv',
      accountId: a.id,
    });
    expect(before.rows).toHaveLength(5);
    expect(before.historyPolicy).toBeUndefined();

    await activate();
    for (const other of [
      await addAccount({ type: 'checking', name: 'Statement-only NRE' }),
      await addAccount({ type: 'cash', name: 'Pocket' }),
    ]) {
      const p = await previewImport(testEnv, {
        ...statement(ROWS),
        format: 'csv',
        accountId: other.id,
      });
      expect(p.rows).toHaveLength(5);
      expect(p.historyPolicy).toBeUndefined();
    }
  });

  it('leaves out every row of a Monefy-only account', async () => {
    const a = await bank();
    await activate({ ...policy, accounts: [{ accountId: a.id, mode: 'monefy_only' }] });
    const p = await previewImport(testEnv, { ...statement(ROWS), format: 'csv', accountId: a.id });
    expect(p.rows).toEqual([]);
    expect(p.historyPolicy?.excludedCount).toBe(5);
    expect(await commitImport(testEnv, p.importId)).toMatchObject({
      added: 0,
      policyExcluded: 5,
    });
    expect(await allTxns()).toEqual([]);
  });

  it('refuses to save when the policy changed after the preview', async () => {
    // Saved before any policy: rows on what become Monefy dates must not slip in.
    const a = await bank();
    const old = await previewImport(testEnv, {
      ...statement(ROWS),
      format: 'csv',
      accountId: a.id,
    });
    await activate();
    await expect(commitImport(testEnv, old.importId)).rejects.toMatchObject({
      code: 'history_policy_changed',
    });

    // Previewed under one policy, saved under another.
    const p = await previewImport(testEnv, { ...statement(ROWS), format: 'csv', accountId: a.id });
    await activate({ ...policy, defaultCutoff: '2024-04-01' });
    await expect(commitImport(testEnv, p.importId)).rejects.toMatchObject({
      code: 'history_policy_changed',
    });

    // A policy change racing the write batch.
    const fresh = await previewImport(testEnv, {
      ...statement(ROWS),
      format: 'csv',
      accountId: a.id,
    });
    const raced = beforeBatch(() => activate({ ...policy, defaultCutoff: '2024-03-01' }));
    await expect(commitImport({ ...testEnv, DB: raced }, fresh.importId)).rejects.toMatchObject({
      code: 'history_policy_changed',
    });
    expect(await allTxns()).toEqual([]);
  });

  it('identifies a saved replacement-month statement before changing ownership and allows an explicit undo', async () => {
    const a = await governed();
    const p = await previewImport(testEnv, { ...statement(ROWS), accountId: a.id });
    await commitImport(testEnv, p.importId);
    const before = await allTxns();
    const feb = before.find((t) => t.date === '2024-02-10')!;
    const check = await previewHistoryPolicy(db, policy);
    expect(check.allowed).toBe(false);
    expect(check.conflicts).toEqual([
      {
        accountId: a.id,
        transactionId: feb.id,
        importId: p.importId,
        reason: 'bank_in_monefy_period',
      },
    ]);
    await expect(
      saveHistoryPolicy(
        db,
        { policy, expectedVersion: check.expectedVersion, previewToken: check.previewToken },
        NOW,
      ),
    ).rejects.toMatchObject({ code: 'history_transition_conflict' });
    expect(await allTxns()).toEqual(before);
    expect((await readPolicy(db)).version).toBe(1);
    await undoImport(db, p.importId);
    expect(await activate()).toMatchObject({ version: 2 });
  });

  it('recognizes statement history saved before the first policy, including a commit racing activation', async () => {
    const a = await bank();
    const p = await previewImport(testEnv, { ...statement([ROWS[0]!]), accountId: a.id });
    const check = await previewHistoryPolicy(db, policy);
    expect(check.allowed).toBe(true);
    const raced = beforeBatch(() => commitImport(testEnv, p.importId));
    await expect(
      saveHistoryPolicy(
        raced,
        { policy, expectedVersion: 0, previewToken: check.previewToken },
        NOW,
      ),
    ).rejects.toMatchObject({ code: 'history_policy_changed' });
    const again = await previewHistoryPolicy(db, policy);
    expect(again.allowed).toBe(false);
    expect(again.conflicts).toMatchObject([
      { importId: p.importId, reason: 'bank_in_monefy_period' },
    ]);
    expect((await readPolicy(db)).version).toBe(0);
  });

  it('leaves an Actual Budget export independent of bank ownership on import and policy changes', async () => {
    const a = await governed();
    const p = await previewImport(testEnv, {
      ...file(
        'Account,Date,Payee,Notes,Category,Amount,Split_Amount,Cleared\nOrchard,2024-01-05,Invented store,,,10.00,,true',
        'actual.csv',
      ),
      accountId: a.id,
    });
    expect(p.format).toBe('actual_csv');
    expect(p.historyPolicy).toBeUndefined();
    expect(await commitImport(testEnv, p.importId)).toMatchObject({ added: 1 });
    expect((await previewHistoryPolicy(db, policy)).allowed).toBe(true);
  });

  it('uses saved bank file provenance even for a provider reference beginning with monefy:', async () => {
    const a = await bank();
    const p = await previewImport(testEnv, {
      ...file(
        'Date,Description,Amount,Reference\n2024-02-29,Invented store,-2.00,monefy:bank-reference',
        'bank.csv',
      ),
      accountId: a.id,
    });
    await commitImport(testEnv, p.importId);
    expect((await allTxns())[0]?.externalId).toBe('monefy:bank-reference');
    await addTxn(a, {
      date: '2024-03-01',
      amount: -200,
      source: 'connector',
      externalId: 'another-bank-ref',
    });
    expect((await previewHistoryPolicy(db, policy)).conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ importId: p.importId, reason: 'bank_in_monefy_period' }),
      ]),
    );
    expect(
      (await previewHistoryPolicy(db, { ...policy, defaultCutoff: '2024-02-29' })).allowed,
    ).toBe(true);
  });

  it('reports a split QIF purchase once while also checking any line moved to a different date', async () => {
    const a = await bank();
    const p = await previewImport(testEnv, { ...file(splitQif, 'card.qif'), accountId: a.id });
    await commitImport(testEnv, p.importId);
    const rows = await allTxns();
    const parent = rows.find((t) => t.isSplitParent)!;
    const child = rows.find((t) => t.splitParentId === parent.id)!;
    const cutoff = { ...policy, defaultCutoff: '2026-11-03' };
    expect((await previewHistoryPolicy(db, cutoff)).conflicts).toMatchObject([
      { transactionId: parent.id, importId: p.importId },
    ]);
    await db
      .prepare('UPDATE transactions SET date = ? WHERE id = ?')
      .bind('2026-10-01', child.id)
      .run();
    expect(
      (await previewHistoryPolicy(db, { ...policy, defaultCutoff: parent.date })).conflicts,
    ).toMatchObject([{ transactionId: child.id, importId: p.importId }]);
  });

  it('a statement with only bank dates saves as before, with nothing left out', async () => {
    const a = await governed();
    const p = await previewImport(testEnv, {
      ...statement(['2024-02-10,Invented pharmacy,-6.00', '2024-05-01,Invented rent,-1000.00']),
      format: 'csv',
      accountId: a.id,
    });
    expect(p.historyPolicy?.excludedCount).toBe(0);
    expect(await commitImport(testEnv, p.importId)).toMatchObject({
      added: 2,
      skipped: 0,
      policyExcluded: 0,
    });
  });
});
