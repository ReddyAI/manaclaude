import { cleanImportPreviews, removeImportFile } from '../src/imports/cleanup';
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

  it('discards an expired save lease, retries file deletion and preserves another copy', async () => {
    const a = await addAccount({ type: 'checking' });
    const upload = { ...statement(), format: 'csv' as const, accountId: a.id };
    const old = await previewImport(testEnv, upload);
    const keep = await previewImport(testEnv, upload);
    const now = new Date('2026-11-06T12:00:00Z');
    const { api } = client({ now: () => now });
    const discard = () => api('POST', `/v1/imports/${old.importId}/discard`);
    await db
      .prepare("UPDATE imports SET status = 'committing', updated_at = ? WHERE id = ?")
      .bind('2026-11-06T11:55:00.000Z', old.importId)
      .run();
    expect((await discard()).status).toBe(409);
    now.setTime(now.getTime() + 1);
    const original = await db
      .prepare('SELECT r2_key FROM imports WHERE id = ?')
      .bind(old.importId)
      .first<string>('r2_key');
    const broken = {
      ...testEnv,
      FILES: {
        async delete() {
          throw new Error('invented storage failure');
        },
      } as unknown as R2Bucket,
    };
    await expect(removeImportFile(broken, old.importId, 'discard', now)).rejects.toThrow(
      'invented storage failure',
    );
    expect((await api('GET', `/v1/imports/${old.importId}`)).status).toBe(404);
    expect(await testEnv.FILES.head(original!)).not.toBeNull();
    expect((await discard()).body).toEqual({ ok: true });
    expect((await discard()).status).toBe(200);
    expect(await testEnv.FILES.head(original!)).toBeNull();
    expect((await commitImport(testEnv, keep.importId)).added).toBe(2);
    expect((await api('POST', `/v1/imports/${keep.importId}/discard`)).status).toBe(409);
    await undoImport(db, keep.importId);
    expect((await api('POST', `/v1/imports/${keep.importId}/discard`)).status).toBe(409);
  });

  it('expires only eligible previews and keeps saved and shared originals', async () => {
    const a = await addAccount({ type: 'checking' });
    const upload = () => previewImport(testEnv, { ...statement(), accountId: a.id });
    const saved = await upload();
    await commitImport(testEnv, saved.importId);
    const savedKey = await db
      .prepare('SELECT r2_key FROM imports WHERE id = ?')
      .bind(saved.importId)
      .first<string>('r2_key');
    const preview = await upload();
    const { r2_key: key, preview_expires_at: expires } = (await db
      .prepare('SELECT r2_key, preview_expires_at FROM imports WHERE id = ?')
      .bind(preview.importId)
      .first<{ r2_key: string; preview_expires_at: string }>())!;
    const now = new Date(expires);
    await cleanImportPreviews(testEnv, new Date(now.getTime() - 1));
    expect(await testEnv.FILES.head(key)).not.toBeNull();
    const put = db.prepare(
      "INSERT INTO imports(id, format, status, file_name, content_type, size, sha256, r2_key, created_at, updated_at, preview_expires_at) VALUES (?, 'csv', ?, 'sample.csv', 'text/csv', 1, 'sample', ?, ?, ?, ?)",
    );
    // Historical copies may refer to the same original.
    for (const [id, status, updated] of [
      ['old_mapping', 'needs_mapping', '2020-01-01'],
      ['old_discard', 'discarded', '2020-01-01'],
      ['used_import', 'discarded', '2020-01-01'],
      ['old_lease', 'committing', '2020-01-01'],
      ['live_lease', 'committing', expires],
      ['failed', 'failed', expires],
    ])
      await put.bind(id, status, savedKey, expires, updated, expires).run();
    await db
      .prepare(
        "UPDATE transactions SET import_id = 'used_import' WHERE id = (SELECT id FROM transactions LIMIT 1)",
      )
      .run();
    await cleanImportPreviews(testEnv, now);
    expect(await testEnv.FILES.head(key)).toBeNull();
    expect(await testEnv.FILES.head(savedKey!)).not.toBeNull();
    const remaining = await db.prepare('SELECT id FROM imports').all<{ id: string }>();
    expect(remaining.results.map((row) => row.id).sort()).toEqual(
      [saved.importId, 'failed', 'live_lease', 'used_import'].sort(),
    );
    expect(await db.prepare('SELECT COUNT(*) AS n FROM import_file_deletions').first('n')).toBe(0);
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

describe('settings the app keeps for itself', () => {
  const everything = {
    savedViews: [
      { id: 'view_1', name: 'Eating out this month', filter: { period: 'this_month', max: 5000 } },
    ],
    homeCards: { order: ['budget', 'review'], hidden: ['netWorth'] },
    dismissedInsights: ['idle_cash|acc_1|2026-12'],
    lowBalances: { acc_1: 50_000 },
    plannedCosts: [
      { id: 'cost_1', name: 'Flight', amount: 60_000, currency: 'USD', date: '2027-01-09' },
    ],
    plannedIncome: { '2027-01': { amount: 500_000, currency: 'USD' } },
    billingNotes: {
      rec_1: { billedBy: 'apple', link: 'https://example.test/account', endsOn: '2027-02-01' },
    },
    debtTerms: {
      acc_2: { dueDay: 31, minimum: 3500, interestRate: '24.99' },
      acc_3: { paidInFull: true, autopay: false },
    },
    debtPlan: { extra: { amount: 0, currency: 'USD' }, order: 'balance' },
    giftCardsInNetWorth: true,
    sharing: {
      rules: [
        {
          id: 'share_1',
          on: 'shop',
          match: 'Corner Market',
          split: { mine: 1, others: [{ person: 'tag_person_1', weight: 1 }] },
          since: '2026-12-01',
        },
      ],
      waiting: [
        {
          transactionId: 'txn_1',
          split: { mine: 0, others: [{ person: 'tag_person_1', weight: 100 }] },
        },
      ],
      paysAs: { tag_person_1: ['jane doe'] },
      leftAlone: ['txn_2'],
    },
  };

  it('stores each of them, and saving one leaves the others alone', async () => {
    const api = client().api;
    expect((await api('PATCH', '/v1/settings', everything)).status).toBe(200);
    expect((await api('GET', '/v1/settings')).body).toMatchObject(everything);
    await api('PATCH', '/v1/settings', { savedViews: [] });
    expect((await api('GET', '/v1/settings')).body).toMatchObject({
      ...everything,
      savedViews: [],
    });
  });

  it.each([
    ['a view with an unknown filter', { savedViews: [{ id: 'v', name: 'x', filter: { by: 1 } }] }],
    ['too many views', { savedViews: Array(51).fill({ id: 'v', name: 'x', filter: {} }) }],
    ['a planned cost of nothing', { plannedCosts: [{ ...everything.plannedCosts[0], amount: 0 }] }],
    ['a month that is not one', { plannedIncome: { '2027-13': { amount: 1, currency: 'USD' } } }],
    ['a link that is not a web page', { billingNotes: { r: { link: 'javascript:alert(1)' } } }],
    ['a due day of 32', { debtTerms: { a: { dueDay: 32 } } }],
    [
      'an extra payment below nothing',
      { debtPlan: { extra: { amount: -1, currency: 'USD' }, order: 'rate' } },
    ],
    ['a fractional balance', { lowBalances: { a: 10.5 } }],
    [
      'a cost shared with nobody',
      {
        sharing: {
          ...everything.sharing,
          rules: [{ ...everything.sharing.rules[0], split: { mine: 1, others: [] } }],
        },
      },
    ],
  ])('refuses %s', async (_what, bad) => {
    const api = client().api;
    expect((await api('PATCH', '/v1/settings', bad)).status).toBe(400);
    expect((await api('GET', '/v1/settings')).body).not.toHaveProperty(Object.keys(bad)[0]!);
  });
});
