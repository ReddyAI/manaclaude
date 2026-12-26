import { peopleIn, type FinanceDataset } from '@manaclaude/shared';

/** What was typed before, and what was said after it. */
export function together(before: string, said: string, longest = Infinity): string {
  return [before.trim(), said].filter(Boolean).join(' ').slice(0, longest);
}

/** More of them would only slow the recognizer down. */
const SHOPS = 60;
const NAMES = 100;

/**
 * Names a recognizer can't know: people you share costs with, your accounts
 * and banks, and the shops you go to most. They are handed to the phone's own
 * recognizer to expect, and to nothing else.
 */
export function yourNames(
  data: Pick<FinanceDataset, 'tags' | 'accounts' | 'transactions'>,
): string[] {
  const visits = new Map<string, number>();
  for (const { name } of data.transactions) visits.set(name, (visits.get(name) ?? 0) + 1);
  const shops = [...visits].sort((a, b) => b[1] - a[1]).slice(0, SHOPS);
  const names = [
    ...peopleIn(data.tags).map((p) => p.name),
    ...data.accounts.flatMap((a) => [a.name, a.institutionName ?? '']),
    ...shops.map(([name]) => name),
  ];
  return [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, NAMES);
}
