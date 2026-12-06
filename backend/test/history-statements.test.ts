import { beforeEach, describe, expect, it } from 'vitest';
import { commitImport, previewImport } from '../src/imports/service';
import { activate, bank, beforeBatch, policy } from './history-fixtures';
import { addAccount, allTxns, file, freshDb, testEnv } from './helpers';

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
