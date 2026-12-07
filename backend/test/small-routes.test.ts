import { beforeEach, describe, expect, it } from 'vitest';
import { commitImport, previewImport, undoImport } from '../src/imports/service';
import { addAccount, db, file, freshDb, testEnv } from './helpers';
import { client } from './worker';

/**
 * Deleting a saved file layout or a stored statement file, bringing back a
 * dismissed alert, and Planning's settings on the Worker. Invented data only.
 */

beforeEach(freshDb);

const statement = () =>
  file(
    [
      'Date,Description,Amount',
      '2026-10-02,Invented grocer,-5.00',
      '2026-10-03,Invented cafe,-6.00',
    ].join('\n'),
    'invented-statement.csv',
  );

describe('saved file layouts', () => {
  it('deletes one, and says so the same way twice', async () => {
    await db
      .prepare(
        "INSERT INTO import_mappings (signature, name, account_id, mapping, created_at, updated_at) VALUES ('sig_1', 'invented.csv', NULL, '{}', '2026-11-01', '2026-11-01')",
      )
      .run();
    const api = client().api;
    expect((await api('DELETE', '/v1/import-mappings/sig_1')).body).toEqual({ deleted: true });
    expect((await api('DELETE', '/v1/import-mappings/sig_1')).body).toEqual({ deleted: false });
    expect(await db.prepare('SELECT count(*) AS n FROM import_mappings').first('n')).toBe(0);
  });
});

describe('stored statement files', () => {
  it('deletes a file that was never saved, with its original', async () => {
    const a = await addAccount({ type: 'checking' });
    const p = await previewImport(testEnv, { ...statement(), format: 'csv', accountId: a.id });
    const key = await db
      .prepare('SELECT r2_key FROM imports WHERE id = ?')
      .bind(p.importId)
      .first<string>('r2_key');
    expect(await testEnv.FILES.get(key!)).not.toBeNull();
    const res = await client().api('DELETE', `/v1/vault/${p.importId}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true });
    expect(await db.prepare('SELECT count(*) AS n FROM imports').first('n')).toBe(0);
    expect(await testEnv.FILES.get(key!)).toBeNull();
    expect((await client().api('DELETE', `/v1/vault/${p.importId}`)).status).toBe(404);
  });

  it('refuses while its transactions are saved, and deletes after an undo', async () => {
    const a = await addAccount({ type: 'checking' });
    const p = await previewImport(testEnv, { ...statement(), format: 'csv', accountId: a.id });
    await commitImport(testEnv, p.importId);
    const refused = await client().api('DELETE', `/v1/vault/${p.importId}`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: 'import_in_use' });
    expect(await db.prepare('SELECT count(*) AS n FROM transactions').first('n')).toBe(2);
    await undoImport(db, p.importId);
    expect((await client().api('DELETE', `/v1/vault/${p.importId}`)).status).toBe(200);
    expect(await db.prepare('SELECT count(*) AS n FROM imports').first('n')).toBe(0);
  });
});

describe('dismissed alerts', () => {
  it('lists dismissed alerts on request and brings one back', async () => {
    await db
      .prepare(
        "INSERT INTO alerts (id, type, transaction_id, recurring_id, message, amount, currency, created_at, dismissed_at) VALUES ('al_1', 'unusual', NULL, NULL, 'Invented unusual charge', -9000, 'USD', '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z')",
      )
      .run();
    const api = client().api;
    type Alerts = { alerts: { id: string; dismissedAt: string | null }[] };
    expect((await api<Alerts>('GET', '/v1/alerts')).body.alerts).toEqual([]);
    expect(
      (await api<Alerts>('GET', '/v1/alerts?dismissed=1')).body.alerts.map((a) => a.id),
    ).toEqual(['al_1']);
    expect((await api('POST', '/v1/alerts/al_1/restore')).body).toEqual({ ok: true });
    const back = (await api<Alerts>('GET', '/v1/alerts')).body.alerts;
    expect(back.map((a) => [a.id, a.dismissedAt])).toEqual([['al_1', null]]);
    expect((await api('POST', '/v1/alerts/al_missing/restore')).status).toBe(404);
  });
});

describe('Planning and budget settings on the Worker', () => {
  const planning = {
    currency: 'INR',
    currentAge: 36,
    retirementAge: 50,
    annualReturn: 0.08,
    inflation: 0.05,
    monthlyContribution: 5_000_000,
    annualExpenses: 120_000_000,
    withdrawalRate: 0.035,
    volatility: 0.18,
  };

  it('saves planning, flex budgeting and rollover, and a second device reads them', async () => {
    const api = client().api;
    const saved = await api('PATCH', '/v1/settings', {
      planning,
      flexBudgeting: true,
      defaultRollover: true,
    });
    expect(saved.status).toBe(200);
    const read = (await api('GET', '/v1/settings')).body;
    expect(read).toMatchObject({ planning, flexBudgeting: true, defaultRollover: true });
    // Other settings are untouched.
    expect(read).toMatchObject({ displayCurrencyMode: 'USD', aiEnabled: true });
  });

  it.each([
    ['a return above 100%', { ...planning, annualReturn: 7 }],
    ['a fractional age', { ...planning, currentAge: 36.5 }],
    ['negative savings', { ...planning, monthlyContribution: -1 }],
    ['an extra field', { ...planning, goal: 1 }],
    ['a missing field', { ...planning, inflation: undefined }],
  ])('refuses planning with %s', async (_what, bad) => {
    const res = await client().api('PATCH', '/v1/settings', { planning: bad });
    expect(res.status).toBe(400);
    expect((await client().api('GET', '/v1/settings')).body).not.toHaveProperty('planning');
  });
});
