import { beforeEach, expect, it, vi } from 'vitest';
import { selectOne } from '../src/db/table';
import { accountsTable, connectionsTable } from '../src/db/tables';
import { applySyncResult } from '../src/sync/apply';
import { syncDueConnections } from '../src/sync/run';
import { reviewAccountMapping } from '../src/link/account-mapping';
import { finishLink } from '../src/link/service';
import { addAccount, addTxn, allTxns, db, freshDb, testEnv } from './helpers';
import { beforeBatch, NOW, provider, result } from './history-fixtures';
import { client } from './worker';

beforeEach(freshDb);
const env = { ...testEnv, CREDENTIALS_SECRET: 'invented-local-key-for-account-tests' };
const now = () => new Date(NOW);
const syncFrom = '2026-10-11';
const connection = (id: string) => selectOne(db, connectionsTable, 'id = ?', [id]);
const base = (id: string) => '/v1/connections/' + id;
type Preview = { previewToken: string; providerAccounts: unknown[] };

function fakeProvider(providerId = 'new-account') {
  return vi.fn<typeof fetch>(async (url) => {
    if (String(url).endsWith('/claim')) return new Response('https://u:p@provider.invalid/feed');
    return Response.json({
      accounts: [
        {
          id: providerId,
          name: 'Invented Checking',
          currency: 'USD',
          balance: '500',
          transactions: [
            { id: 'old-date', posted: Date.parse('2026-10-10') / 1000, amount: '-42.00' },
            { id: 'ref-1', posted: Date.parse('2026-10-11') / 1000, amount: '-1.50' },
          ],
        },
      ],
    });
  });
}

async function link(fetch: typeof globalThis.fetch, connectionId?: string) {
  const { api } = client({ fetch, now }, env);
  const reply = await api<{ connectionIds: string[] }>('POST', '/v1/link/simplefin', {
    setupToken: btoa('https://provider.invalid/claim'),
    connectionId,
    reviewAccounts: true,
  });
  expect(reply.status).toBe(201);
  const id = reply.body.connectionIds[0]!;
  return { api, id, preview: () => api<Preview>('POST', base(id) + '/account-mapping/preview') };
}
const mapping = (accountId: string, previewToken: string) => ({
  previewToken,
  mappings: [{ providerAccountId: 'new-account', accountId, syncFrom }],
});

it('holds a new login and reuses a manual account with replay and a transaction start date', async () => {
  const a = await addAccount({ name: 'My checking', type: 'checking' });
  const old = await addTxn(a, {
    date: '2026-10-10',
    amount: -4200,
    notes: 'My saved note',
    source: 'import',
  });
  const fetch = fakeProvider();
  const { api, id, preview } = await link(fetch);
  expect((await api('POST', base(id) + '/account-mapping/preview', undefined, null)).status).toBe(
    401,
  );
  expect((await api('POST', base(id) + '/sync?force=true')).body).toMatchObject({
    skippedBecause: 'account_mapping',
  });
  expect(await syncDueConnections(env, { fetch, now })).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
  const p = await preview();
  expect(p.status).toBe(200);
  expect(p.body.providerAccounts).toMatchObject([
    { candidates: [{ accountId: a.id, earliestSyncFrom: syncFrom }] },
  ]);
  expect((await connection(id))?.accountIds).toEqual([]);
  const request = mapping(a.id, p.body.previewToken);
  const commit = (input: unknown) => api('POST', base(id) + '/account-mapping/commit', input);
  expect(
    (await commit({ ...request, mappings: [{ ...request.mappings[0], syncFrom: '2026-10-10' }] }))
      .status,
  ).toBe(400);
  expect((await commit(request)).body).toMatchObject({ connectionId: id, replayed: false });
  expect((await commit(request)).body).toMatchObject({ connectionId: id, replayed: true });
  expect(await allTxns()).toEqual([old]);
  expect((await api('POST', base(id) + '/sync')).body).toMatchObject({
    outcome: 'ok',
    summary: { inserted: 1, accountsCreated: 0 },
  });
  expect(await selectOne(db, accountsTable, 'id = ?', [a.id])).toMatchObject({
    connectionId: id,
    externalId: 'new-account',
    name: a.name,
    balance: 50000,
  });
  expect(await allTxns()).toMatchObject([old, { accountId: a.id, amount: -150, connectionId: id }]);
});

it('retires the old account identity and keeps provider transaction IDs distinct', async () => {
  const { connectionId: oldId } = await finishLink(env, {
    connectorId: 'sophtron',
    institutionName: 'Invented Bank',
    credentials: {},
    now: now(),
  });
  const a = await addAccount({ type: 'checking', connectionId: oldId, externalId: 'new-account' });
  const other = await addAccount({ type: 'checking', connectionId: oldId, externalId: 'other' });
  const old = await addTxn(a, {
    date: '2026-10-10',
    amount: -4200,
    externalId: 'ref-1',
    source: 'connector',
    connectionId: oldId,
    categoryId: 'cat_groceries',
    notes: 'Keep my note',
  });
  const oldConnection = (await connection(oldId))!;
  const { api, id, preview } = await link(fakeProvider());
  const { body: p } = await preview();
  expect(
    await api('POST', base(id) + '/account-mapping/commit', mapping(a.id, p.previewToken)),
  ).toMatchObject({ status: 200 });
  expect((await connection(oldId))?.accountIds).toEqual([other.id]);
  const stale = result([a, other], [provider(a, syncFrom), provider(other, syncFrom)]);
  expect(await applySyncResult(db, oldConnection, stale, NOW)).toMatchObject({
    accountsCreated: 0,
    inserted: 1,
  });
  expect((await api('POST', base(id) + '/sync')).body).toMatchObject({
    outcome: 'ok',
    summary: { inserted: 1 },
  });
  expect((await allTxns()).filter((t) => t.accountId === a.id)).toMatchObject([
    old,
    { connectionId: id, externalId: 'ref-1', amount: -150 },
  ]);
});

it('refuses stale repair proposals and a sync from before the repair', async () => {
  const { connectionId } = await finishLink(env, {
    connectorId: 'simplefin',
    institutionName: 'Bank',
    credentials: { SIMPLEFIN_ACCESS_URL: 'https://u:p@provider.invalid/feed' },
    now: now(),
  });
  const a = await addAccount({ type: 'checking', connectionId, externalId: 'old-account' });
  const old = await addTxn(a, {
    date: '2026-10-10',
    amount: -4500,
    externalId: 'ref-1',
    source: 'connector',
    connectionId,
  });
  const fetch = fakeProvider();
  const { api, id, preview } = await link(fetch, connectionId);
  const { body: p } = await preview();
  const input = mapping(a.id, p.previewToken);
  const changed = client({ fetch: fakeProvider('changed'), now }, env).api;
  expect((await changed('POST', base(id) + '/account-mapping/commit', input)).body).toMatchObject({
    error: 'account_mapping_changed',
  });
  const raced = { ...env, DB: beforeBatch(() => addTxn(a, { date: syncFrom, amount: -3 })) };
  await expect(reviewAccountMapping(raced, id, { fetch, now }, input)).rejects.toMatchObject({
    code: 'history_policy_changed',
  });
  expect((await selectOne(db, accountsTable, 'id = ?', [a.id]))?.externalId).toBe('old-account');
  const { body: fresh } = await preview();
  expect(
    await api('POST', base(id) + '/account-mapping/commit', {
      previewToken: fresh.previewToken,
      mappings: [{ ...input.mappings[0], syncFrom: '2026-10-12' }],
    }),
  ).toMatchObject({ status: 200 });
  await expect(
    applySyncResult(db, (await connection(id))!, result([a], []), NOW, {
      accountMappingResult: null,
    }),
  ).rejects.toMatchObject({ code: 'history_policy_changed' });
  expect((await allTxns())[0]).toEqual(old);
});
