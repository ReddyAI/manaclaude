import {
  formatMoney,
  formatShortDate,
  type Account,
  type ImportPreview,
  type ImportPreviewRow,
} from '@manaclaude/shared';
import type { ImportPlan } from './importFlow';

/**
 * The words around a Venmo statement. A payment Venmo took straight from a
 * bank or card is on that account's own list too, so its name and note go
 * there instead of adding it a second time.
 */

/** What a row does besides adding a payment; null for most. */
export function venmoRowNote(row: ImportPreviewRow, accounts: readonly Account[]): string | null {
  if (row.bankLine) {
    const { accountId, name, date } = row.bankLine;
    const where = accounts.find((a) => a.id === accountId)?.name ?? 'your bank';
    return `Names "${name}" of ${formatShortDate(date)} in ${where}`;
  }
  // Settled by an earlier import.
  if (row.matchedTransactionId) return null;
  if (row.paidWith) return `Paid with ${row.paidWith}`;
  const fee = row.also?.find((part) => part.part === 'fee');
  return fee ? `And a fee of ${formatMoney(-fee.amount, row.currency ?? 'USD')}` : null;
}

/** What happens to the payments a bank or card made by itself, and to the balance. */
export function venmoSummary(
  preview: ImportPreview,
  plan: ImportPlan,
  accounts: readonly Account[],
): string[] {
  const said: string[] = [];
  if (plan.named > 0)
    said.push(
      `Your bank already lists ${plan.named} of these payments. ${plan.named === 1 ? 'It gets' : 'They get'} the name and the note, and nothing is added twice.`,
    );
  const waiting = plan.importing.filter((r) => r.paidWith).length;
  if (waiting > 0)
    said.push(
      waiting === 1
        ? "A bank or card made 1 payment that isn't on its own list here yet. It is saved with a transfer from there, which takes the bank's line once it arrives."
        : `A bank or card made ${waiting} payments that aren't on its own list here yet. Each is saved with a transfer from there, which takes the bank's line once it arrives.`,
    );
  return [...said, ...balanceText(preview, accounts)];
}

/** The balance a save gives an account you keep by hand. */
export function balanceText(preview: ImportPreview, accounts: readonly Account[]): string[] {
  const { balance } = preview;
  const account = balance && accounts.find((a) => a.id === balance.accountId);
  return account
    ? [
        `${account.name} gets the closing balance of ${formatShortDate(balance.date)}: ${formatMoney(balance.amount, balance.currency)}.`,
      ]
    : [];
}
