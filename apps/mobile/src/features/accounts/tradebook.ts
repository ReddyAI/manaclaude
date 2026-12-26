import * as DocumentPicker from 'expo-document-picker';
import type {
  Account,
  Connection,
  ZerodhaTradebookPreview,
  ZerodhaTradebookResult,
} from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';
import { fileForm } from '../../data/backend/upload';
import type { PickedFile } from '../import/importApi';
import { expectBack } from '../lock/trip';

/**
 * Past Zerodha equity trades from a Zerodha Console tradebook CSV
 * (contract "11. Historical Zerodha equity trades"). Kite only serves the
 * day's fills, so missed days come from the file: preview first, then send
 * the same file with the preview's token. The Worker keeps no copy of the file.
 */

export const TRADEBOOK_MAX_BYTES = 2_000_000;

const path = (id: string, step: 'preview' | 'commit') =>
  `/v1/accounts/${encodeURIComponent(id)}/zerodha-tradebook/${step}`;

/** True for an INR brokerage account linked through Zerodha Kite. */
export function isTradebookAccount(account: Account, connections: readonly Connection[]): boolean {
  if (account.type !== 'brokerage' || account.currency !== 'INR' || !account.connectionId)
    return false;
  return connections.some((c) => c.id === account.connectionId && c.connectorId === 'zerodha_kite');
}

async function send<T>(
  accountId: string,
  step: 'preview' | 'commit',
  file: PickedFile,
  token?: string,
) {
  const form = await fileForm(file.uri, file.name, file.mimeType || 'text/csv', {
    previewToken: token,
  });
  return api<T>('POST', path(accountId, step), form, { timeoutMs: 90_000 });
}

export function previewTradebook(accountId: string, file: PickedFile) {
  return send<ZerodhaTradebookPreview>(accountId, 'preview', file);
}

export function commitTradebook(accountId: string, file: PickedFile, previewToken: string) {
  return send<ZerodhaTradebookResult>(accountId, 'commit', file, previewToken);
}

/** True when the answer is lost or the Worker says the file or history changed: preview again. */
export function shouldPreviewAgain(e: unknown): boolean {
  return (
    e instanceof BackendError &&
    (e.offline || e.status >= 500 || (e.status === 409 && e.code === 'tradebook_changed'))
  );
}

/** A refusal in plain words. */
export function tradebookErrorText(e: unknown): string {
  if (!(e instanceof BackendError)) return 'The file could not be read on this device.';
  if (e.status === 409 && e.code === 'trade_conflict')
    return 'A trade in this file disagrees with one your backend already has, so nothing was added. Check the trade on Zerodha Console before trying again.';
  if (e.status === 404)
    return 'Your backend does not see this as a synced Zerodha INR brokerage account, so nothing was added.';
  if (e.status === 400)
    return `${e.message} Use the equity tradebook CSV from Zerodha Console, up to 2 MB and 5,000 rows, with NSE or BSE trades only.`;
  return e.message;
}

export function tradebookCounts(r: ZerodhaTradebookResult): string {
  const added = r.added === 1 ? '1 trade' : `${r.added} trades`;
  const had = r.duplicates === 1 ? '1 was' : `${r.duplicates} were`;
  return `${r.rows} rows read: ${added} to add, ${had} already on your backend.`;
}

/** Opens the file picker for a tradebook CSV. null when cancelled; a string when the file is too large. */
export async function pickTradebookFile(): Promise<PickedFile | string | null> {
  expectBack();
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled) return null;
  const asset = res.assets[0];
  if (!asset) return null;
  if (asset.size !== undefined && asset.size > TRADEBOOK_MAX_BYTES)
    return 'This file is larger than 2 MB. Download a shorter date range from Zerodha Console.';
  return { uri: asset.uri, name: asset.name, mimeType: 'text/csv' };
}
