import type { Connection, ConnectorContext, ProviderTransaction } from '@manaclaude/shared';
import { parseDateWithFormat } from '@manaclaude/shared';
import { syncSimplefin } from './adapters/simplefin';
import { syncSophtron } from './adapters/sophtron';
import { ConnectorConfigError, ProviderDataError } from './errors';
import type { BankHistoryWindow } from './util/dates';

export function supportsBankHistory(id: string) {
  return id === 'sophtron' || id === 'simplefin';
}

/** Current account identities for mapping. No historical transaction scan. */
export async function listBankAccounts(ctx: ConnectorContext, connection: Connection) {
  if (!supportsBankHistory(connection.connectorId))
    throw new ConnectorConfigError('This connector does not support bank account mapping.');
  const read = connection.connectorId === 'sophtron' ? syncSophtron : syncSimplefin;
  return (await read(ctx, connection, undefined, { accountsOnly: true })).accounts;
}

/** Returns only posted rows in this account's normalized calendar window. */
export async function fetchBankHistory(
  ctx: ConnectorContext,
  connection: Connection,
  window: BankHistoryWindow,
) {
  if (!supportsBankHistory(connection.connectorId))
    throw new ConnectorConfigError('This connector does not support gap-month history.');
  const read = connection.connectorId === 'sophtron' ? syncSophtron : syncSimplefin;
  const result = await read(ctx, connection, window);
  if (result.accounts.filter((a) => a.externalId === window.accountExternalId).length !== 1)
    throw new ProviderDataError(connection.connectorId, 'selected account unavailable');
  const byId = new Map<string, ProviderTransaction>();
  for (const t of result.transactions) {
    if (t.accountExternalId !== window.accountExternalId || t.pending) continue;
    if (!parseDateWithFormat(t.date, 'YYYY-MM-DD'))
      throw new ProviderDataError(connection.connectorId, 'invalid transaction date');
    if (t.date < window.start || t.date >= window.endExclusive) continue;
    if (!t.externalId || !Number.isSafeInteger(t.amount))
      throw new ProviderDataError(connection.connectorId, 'invalid transaction');
    const earlier = byId.get(t.externalId);
    if (earlier && JSON.stringify(earlier) !== JSON.stringify(t))
      throw new ProviderDataError(connection.connectorId, 'conflicting transaction identity');
    byId.set(t.externalId, t);
  }
  return [...byId.values()].sort((a, b) => (a.externalId < b.externalId ? -1 : 1));
}
