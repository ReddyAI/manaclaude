import { kiteTradeKey, planInvestmentSync } from '@manaclaude/connectors';
import {
  parseCsvTable,
  parseDateWithFormat,
  valueInMinor,
  fromScaled,
  toScaled,
  type ProviderActivity,
  type ProviderHolding,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { activitiesTable, securitiesTable, holdingsTable, taxLotsTable } from '../db/tables';
import { bulkByIdsSpecs, bulkInsertSpecs, bulkUpdateSpecs, runSpecs } from '../db/bulk';
import {
  investmentRevision,
  investmentGuards,
  archiveInvestmentChanges,
  advanceInvestmentRevision,
} from '../sync/investments';
import { badRequest, conflict, notFound } from '../util/errors';
import { sha256Hex } from '../util/ids';

function readTradebook(csv: string, accountExternalId: string, today: string) {
  const [header, ...rows] = parseCsvTable(csv, ',');
  const fields = header?.map((h) => h.trim().toLowerCase().replaceAll(' ', '_'));
  const required = [
    'symbol',
    'trade_date',
    'exchange',
    'trade_type',
    'quantity',
    'price',
    'trade_id',
  ];
  if (
    !fields ||
    new Set(fields).size !== fields.length ||
    required.some((k) => !fields.includes(k)) ||
    !rows.length ||
    rows.length > 5000
  )
    throw badRequest(
      'Use a Zerodha Console equity tradebook CSV with 1 to 5,000 trades.',
      'invalid_tradebook',
    );
  const distinct = new Map<string, ProviderActivity>();
  for (const [index, cells] of rows.entries()) {
    const get = (name: string) => cells[fields.indexOf(name)]?.trim() ?? '';
    const symbol = get('symbol').toUpperCase(),
      exchange = get('exchange').toUpperCase(),
      tradeId = get('trade_id');
    const type = get('trade_type').toLowerCase(),
      rawDate = get('trade_date');
    const date =
      parseDateWithFormat(rawDate, 'YYYY-MM-DD') ??
      parseDateWithFormat(rawDate, 'DD-MM-YYYY') ??
      parseDateWithFormat(rawDate, 'DD/MM/YYYY');
    const quantity = get('quantity'),
      rawPrice = get('price');
    const invalid = () =>
      badRequest('Check equity tradebook row ' + (index + 2) + '.', 'invalid_tradebook');
    if (
      cells.length !== fields.length ||
      !date ||
      date > today ||
      !/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(rawDate) ||
      !/^[A-Z0-9][A-Z0-9.&_-]{0,49}$/.test(symbol) ||
      !['NSE', 'BSE'].includes(exchange) ||
      (fields.includes('segment') &&
        !['EQ', 'EQUITY', 'CM'].includes(get('segment').toUpperCase())) ||
      (fields.includes('currency') && get('currency').toUpperCase() !== 'INR') ||
      !/^\d{1,32}$/.test(tradeId) ||
      (type !== 'buy' && type !== 'sell') ||
      !/^[1-9]\d{0,9}$/.test(quantity) ||
      !/^\d{1,10}(?:\.\d{1,6})?$/.test(rawPrice)
    )
      throw invalid();
    const price = fromScaled(toScaled(rawPrice));
    const amount = valueInMinor(quantity, price, 'INR');
    if (!Number.isSafeInteger(amount) || amount <= 0) throw invalid();
    const externalId = kiteTradeKey(date, exchange, tradeId);
    const activity: ProviderActivity = {
      externalId,
      accountExternalId,
      symbol,
      type,
      date,
      quantity,
      price,
      amount: type === 'buy' ? -amount : amount,
      fees: 0,
      currency: 'INR',
      splitRatio: null,
    };
    const prior = distinct.get(externalId);
    if (prior && JSON.stringify(prior) !== JSON.stringify(activity))
      throw conflict('One trade ID has different fills in this file.', 'trade_conflict');
    distinct.set(externalId, activity);
  }
  return { rows: rows.length, trades: [...distinct.values()] };
}

const target = `SELECT a.external_id FROM accounts a JOIN connections c ON a.connection_id=c.id
 WHERE a.id=? AND c.id=? AND c.connector_id='zerodha_kite' AND a.currency='INR' AND a.type='brokerage'`;

/** Recover delivered equity fills without advancing a live sync, touching
 * account balances, or treating absent holdings as liquidations. */
export async function zerodhaTradebook(
  db: D1Database,
  accountId: string,
  file: File,
  now: string,
  previewToken?: string,
) {
  if (!file.size || file.size > 2_000_000)
    throw badRequest('Use a nonempty CSV up to 2 MB.', 'invalid_tradebook');
  const revision = await investmentRevision(db);
  const connectionId = await db
    .prepare('SELECT connection_id FROM accounts WHERE id=?')
    .bind(accountId)
    .first<string>('connection_id');
  const externalId =
    connectionId &&
    (await db.prepare(target).bind(accountId, connectionId).first<string>('external_id'));
  if (!externalId || !connectionId)
    throw notFound('Choose a synced Zerodha INR brokerage account.');
  const csv = await file.text();
  const { rows, trades } = readTradebook(csv, externalId, now.slice(0, 10));
  const token = await sha256Hex(
    new TextEncoder().encode(JSON.stringify([accountId, connectionId, externalId, revision, csv])),
  );
  if (previewToken !== undefined && previewToken !== token)
    throw conflict('The file or investment history changed. Preview again.', 'tradebook_changed');
  const [securities, holdings, taxLots, activities] = await Promise.all([
    selectAll(db, securitiesTable),
    selectAll(db, holdingsTable, "account_id=? AND source='connector'", [accountId]),
    selectAll(db, taxLotsTable, 'holding_id IN (SELECT id FROM holdings WHERE account_id=?)', [
      accountId,
    ]),
    selectAll(db, activitiesTable, 'account_id=?', [accountId]),
  ]);
  const bySecurity = new Map(securities.map((s) => [s.id, s]));
  const byId = new Map(activities.map((a) => [a.externalId, a]));
  const missing = trades.filter((trade) => {
    const [, date, exchange, number] = trade.externalId.split(':');
    const legacy = byId.get(number!);
    const match = byId.get(trade.externalId) ?? (legacy?.date === date ? legacy : null);
    if (!match) return true;
    const security = bySecurity.get(match.securityId ?? '');
    if (
      match.source !== 'connector' ||
      security?.symbol !== trade.symbol ||
      (security.exchange && security.exchange !== exchange) ||
      match.type !== trade.type ||
      match.date !== trade.date ||
      match.quantity !== trade.quantity ||
      match.price !== trade.price ||
      match.amount !== trade.amount ||
      match.currency !== 'INR'
    )
      throw conflict(
        'An existing fill disagrees with this tradebook. Review it before importing.',
        'trade_conflict',
      );
    return false;
  });
  const touched = new Set(missing.map((a) => a.externalId.split(':')[2] + ':' + a.symbol));
  const positions: ProviderHolding[] = [];
  for (const h of holdings) {
    const s = bySecurity.get(h.securityId);
    if (
      !s ||
      !touched.has(s.exchange + ':' + s.symbol) ||
      taxLots.some((l) => l.holdingId === h.id && l.source === 'broker')
    )
      continue;
    positions.push({
      accountExternalId: externalId,
      symbol: s.symbol,
      name: s.name,
      securityType: s.type,
      exchange: s.exchange,
      quantity: h.quantity,
      price: h.price,
      currency: h.currency,
      costBasis: h.costBasis,
      lots: null,
    });
  }
  const plan = planInvestmentSync({
    connectionId,
    connectorId: 'zerodha_kite',
    accounts: new Map([[externalId, accountId]]),
    securities,
    holdings,
    taxLots,
    activities,
    now,
    result: { holdings: positions, activities: missing },
  });
  if (plan.activityUpdates.length || plan.activityInserts.length !== missing.length)
    throw conflict('Review overlapping trades.', 'trade_conflict');
  const summary = {
    rows,
    duplicates: rows - missing.length,
    added: missing.length,
    warnings: plan.warnings,
  };
  if (previewToken === undefined)
    return {
      ...summary,
      previewToken: token,
      examples: missing.slice(0, 10).map(({ date, symbol, type, quantity, price, amount }) => ({
        date,
        symbol,
        type,
        quantity,
        price,
        amount,
      })),
    };
  const [guard, release] = investmentGuards(revision, {
    sql: '(' + target + ')=?',
    params: [accountId, connectionId, externalId],
  });
  const specs = [
    guard,
    ...archiveInvestmentChanges(plan, holdings, taxLots, connectionId, now),
    ...bulkInsertSpecs(securitiesTable, plan.securityInserts),
    ...bulkInsertSpecs(activitiesTable, plan.activityInserts),
    ...bulkByIdsSpecs(
      'DELETE FROM tax_lots WHERE id IN (SELECT value FROM json_each(?1))',
      plan.lotRemovals,
    ),
    ...bulkUpdateSpecs(
      taxLotsTable,
      plan.lotUpdates.map((u) => ({ key: { id: u.id }, changes: u.changes })),
    ),
    ...bulkInsertSpecs(taxLotsTable, plan.lotInserts),
    advanceInvestmentRevision,
    release,
  ];
  if (specs.length > 38)
    throw badRequest('Split the tradebook into smaller date ranges.', 'tradebook_too_large');
  try {
    if (missing.length) await runSpecs(db, specs);
  } catch (error) {
    if (error instanceof Error && error.message.includes('investment_valid = 1'))
      throw conflict('Investments changed. Preview again.', 'tradebook_changed');
    throw error;
  }
  return summary;
}
