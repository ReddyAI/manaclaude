import {
  convertAmount,
  personOn,
  type CurrencyCode,
  type FinanceDataset,
  type Transaction,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import { kindLabel } from '../transactions/edit';
import { decimal, toCsv, type Cell } from './csv';

const yes = (on: boolean) => (on ? 'yes' : '');

/**
 * Transactions as a spreadsheet, newest first as given. A split goes in as its
 * parts, so the amounts add up; the bank's text on each part says what it
 * belongs to. The second amount is in the report currency at the day's rate.
 */
export function transactionsCsv(
  transactions: readonly Transaction[],
  data: Pick<FinanceDataset, 'categoryGroups' | 'tags' | 'fxRates'>,
  lookups: Lookups,
  currency: CurrencyCode,
): string {
  const groups = new Map(data.categoryGroups.map((g) => [g.id, g.name]));
  const tags = new Map(data.tags.map((t) => [t.id, t.name]));
  const rows = transactions
    .filter((t) => !t.isSplitParent)
    .map((t): Cell[] => {
      const category = t.categoryId ? lookups.categoriesById.get(t.categoryId) : undefined;
      const converted = convertAmount(t.amount, t.currency, currency, data.fxRates, {
        mode: 'on',
        date: t.date,
      });
      return [
        t.date,
        t.name,
        t.rawName,
        decimal(t.amount, t.currency),
        t.currency,
        converted === null ? null : decimal(converted, currency),
        category?.name,
        category ? groups.get(category.groupId) : null,
        lookups.accountsById.get(t.accountId)?.name,
        t.tagIds
          .map((id) => tags.get(id))
          .filter(Boolean)
          .join('; '),
        t.notes,
        // The tag beside it says whose.
        personOn(t) ? 'Shared cost' : t.kind === 'regular' ? null : kindLabel(t.kind),
        yes(t.pending),
        yes(t.reviewed),
        yes(t.excluded),
      ];
    });
  return toCsv(
    [
      'Date',
      'Name',
      'Bank text',
      'Amount',
      'Currency',
      `Amount in ${currency}`,
      'Category',
      'Group',
      'Account',
      'Tags',
      'Notes',
      'Kind',
      'Pending',
      'Reviewed',
      'Left out of reports',
    ],
    rows,
  );
}
