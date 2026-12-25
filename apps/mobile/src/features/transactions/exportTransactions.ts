import type { CurrencyCode, Transaction } from '@manaclaude/shared';
import { todayLocal } from '@manaclaude/shared';
import { buildLookups } from '../../data/selectors';
import { getSettings } from '../../data/settingsStore';
import { getFinance } from '../../data/store';
import { fileSlug } from '../export/csv';
import { saveFile } from '../export/saveFile';
import { transactionsCsv } from '../export/transactionsCsv';

/** Saves these transactions as a CSV file. Returns what went wrong, or null. */
export async function exportTransactions(
  transactions: readonly Transaction[],
  name: string,
  currency: CurrencyCode,
): Promise<string | null> {
  const data = getFinance();
  try {
    await saveFile({
      name: `${fileSlug(name)}-${todayLocal()}.csv`,
      type: 'text/csv',
      content: transactionsCsv(
        transactions,
        data,
        buildLookups(data, getSettings().moneyPolicies),
        currency,
      ),
    });
    return null;
  } catch {
    return 'The file could not be saved. Try again.';
  }
}
