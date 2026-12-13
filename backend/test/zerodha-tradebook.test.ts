import { beforeEach, expect, it } from 'vitest';
import { selectAll } from '../src/db/table';
import { activitiesTable, holdingsTable, taxLotsTable, connectionsTable } from '../src/db/tables';
import { applySyncResult } from '../src/sync/apply';
import { addAccount, db, freshDb } from './helpers';
import { connection, result, NOW } from './history-fixtures';
import { client, upload } from './worker';

beforeEach(freshDb);
const header =
  'symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time';
const buy = 'ORCH,,2025-02-14,NSE,EQ,EQ,buy,false,3,123.45,10002,900000001,2025-02-14T09:32:10';
const sale = 'ORCH,,2025-05-22,NSE,EQ,EQ,sell,false,1,150,10002,900000002,2025-05-22T14:16:02';
const csv = [header, buy, buy, sale].join('\n');
const { api } = client({ now: () => new Date(NOW) });
async function setup() {
  const c = await connection();
  c.connectorId = 'zerodha_kite';
  await db.prepare("UPDATE connections SET connector_id='zerodha_kite'").run();
  const a = await addAccount({
    connectionId: c.id,
    externalId: 'kite_01',
    currency: 'INR',
    type: 'brokerage',
  });
  const original = result([a], []);
  original.holdings.push({
    accountExternalId: 'kite_01',
    symbol: 'ORCH',
    name: 'ORCH',
    securityType: 'equity',
    exchange: 'NSE',
    currency: 'INR',
    quantity: '2',
    price: '150',
    costBasis: 24690,
    lots: null,
  });
  await applySyncResult(db, c, original, NOW);
  const base = '/v1/accounts/' + a.id + '/zerodha-tradebook/';
  const preview = (text = csv) =>
    api<{ previewToken: string; added: number }>(
      'POST',
      base + 'preview',
      upload({}, text, 'equity.csv'),
    );
  const commit = (token: string, text = csv) =>
    api('POST', base + 'commit', upload({ previewToken: token }, text, 'equity.csv'));
  return { a, c, original, preview, commit };
}
it('recovers historical fills once, keeps the broker snapshot and archives the prior basis', async () => {
  const { preview, commit, c, original } = await setup();
  const before = await selectAll(db, holdingsTable),
    conn = await selectAll(db, connectionsTable);
  const p = await preview();
  expect(p).toMatchObject({ status: 200, body: { rows: 3, added: 2, duplicates: 1 } });
  expect(await selectAll(db, activitiesTable)).toHaveLength(0);
  expect((await commit(p.body.previewToken, csv.replace('123.45', '100.00'))).status).toBe(409);
  expect((await commit(p.body.previewToken)).status).toBe(200);
  expect((await commit(p.body.previewToken)).status).toBe(409);
  expect(await selectAll(db, holdingsTable)).toEqual(before);
  expect(await selectAll(db, connectionsTable)).toEqual(conn);
  expect(await selectAll(db, taxLotsTable)).toMatchObject([
    { acquiredOn: '2025-02-14', quantity: '2', costBasis: 24690 },
  ]);
  expect(
    await db.prepare('SELECT count(*) AS n FROM investment_archive').first('n'),
  ).toBeGreaterThan(0);
  expect((await preview()).body.added).toBe(0);
  original.activities.push({
    accountExternalId: 'kite_01',
    externalId: 'kite:2025-02-14:NSE:10002',
    symbol: 'ORCH',
    type: 'buy',
    date: '2025-02-14',
    quantity: '3',
    price: '123.45',
    amount: -37035,
    fees: 0,
    currency: 'INR',
    splitRatio: null,
  });
  await applySyncResult(db, c, original, NOW);
  expect(await selectAll(db, activitiesTable)).toHaveLength(2);
});
it('recognizes pre-upgrade trade IDs and rejects invalid, conflicting or misdirected history', async () => {
  const { preview, commit, c, original } = await setup();
  original.activities.push({
    accountExternalId: 'kite_01',
    externalId: '10002',
    symbol: 'ORCH',
    type: 'buy',
    date: '2025-02-14',
    quantity: '3',
    price: '123.45',
    amount: -37035,
    fees: 0,
    currency: 'INR',
    splitRatio: null,
  });
  await applySyncResult(db, c, original, NOW);
  const p = await preview();
  expect(p.body.added).toBe(1);
  for (const invalid of [
    buy.replace('EQ,', 'FO,'),
    buy.replace('123.45', '-2'),
    buy.replace('2025-02-14', '2025-02-30'),
  ])
    expect((await preview(header + '\n' + invalid)).status).toBe(400);
  expect((await preview(header + '\n' + buy.replace('123.45', '300'))).status).toBe(409);
  await db.prepare("UPDATE connections SET connector_id='coinbase'").run();
  expect((await commit(p.body.previewToken)).status).toBe(404);
  expect(await selectAll(db, activitiesTable)).toHaveLength(1);
});
it.each(['coinbase', 'wazirx'])(
  'saves the %s continuation only after its local page commits',
  async (connectorId) => {
    const c = await connection();
    c.connectorId = connectorId;
    await db.prepare('UPDATE connections SET connector_id=?').bind(connectorId).run();
    const a = await addAccount({ type: 'crypto', connectionId: c.id, externalId: 'x' });
    const first = result([a], []);
    first.nextCursor = JSON.stringify({ [connectorId]: { market: 'example' } });
    expect((await applySyncResult(db, c, first, NOW)).more).toBe(true);
    const saved = (await selectAll(db, connectionsTable))[0]!;
    expect(saved).toMatchObject({
      syncCursor: first.nextCursor,
      status: 'syncing',
      lastSuccessfulSyncAt: null,
    });
    first.nextCursor = JSON.stringify({ since: '2026-11-05' });
    expect((await applySyncResult(db, saved, first, NOW)).more).toBe(false);
    expect((await selectAll(db, connectionsTable))[0]).toMatchObject({
      status: 'healthy',
      lastSuccessfulSyncAt: NOW,
    });
  },
);
