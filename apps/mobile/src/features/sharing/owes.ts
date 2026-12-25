import { formatMoney, type MinorUnits, type PersonAccount } from '@manaclaude/shared';

/** Each currency someone's account isn't even in, the biggest first. */
export function openAmounts(
  account: PersonAccount | undefined,
): { currency: string; amount: MinorUnits }[] {
  return [...(account?.owes ?? [])]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

/** "Owes you $45.00", "You owe $12.00" or "Nothing open". */
export function owesText(account: PersonAccount | undefined): string {
  const open = openAmounts(account);
  if (open.length === 0) return 'Nothing open';
  const list = (sign: 1 | -1) =>
    open
      .filter((o) => Math.sign(o.amount) === sign)
      .map((o) => formatMoney(Math.abs(o.amount), o.currency))
      .join(' and ');
  const [theirs, yours] = [list(1), list(-1)];
  if (theirs && yours) return `Owes you ${theirs}, and you owe ${yours}`;
  return theirs ? `Owes you ${theirs}` : `You owe ${yours}`;
}
