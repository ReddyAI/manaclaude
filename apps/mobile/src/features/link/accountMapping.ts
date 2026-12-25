import type {
  AccountMappingChoice,
  AccountMappingPreview,
  AccountMappingProviderAccount,
  LocalDate,
} from '@manaclaude/shared';
import { fileDate } from '../import/fileDates';
import { isLocalDate } from '../import/importFlow';

/**
 * The rules of attaching a SimpleFIN or Sophtron login to accounts you
 * already have (Codex's #56), with no screen in them.
 */

/** Per provider account: null keeps it a new account. */
export interface MappingPick {
  accountId: string;
  /** "YYYY-MM-DD". */
  syncFrom: string;
}
export type MappingPicks = Record<string, MappingPick | null>;

/** The Worker allows this many attachments in one commit. */
export const MAX_MAPPINGS = 20;

/** Provider accounts with a real choice: not already linked, not retired, with at least one match. */
export function choosable(preview: AccountMappingPreview): AccountMappingProviderAccount[] {
  return preview.providerAccounts.filter(
    (p) => p.linkedAccountId === null && !p.retired && p.candidates.length > 0,
  );
}

/** The first day the provider may start filling this account: its own limit, else today. */
export function defaultSyncFrom(
  provider: AccountMappingProviderAccount,
  accountId: string,
  today: LocalDate,
): LocalDate {
  const c = provider.candidates.find((x) => x.accountId === accountId);
  return c?.earliestSyncFrom ?? today;
}

/** Keeps picks that still fit a new preview (same provider account, same candidate). */
export function carryPicks(picks: MappingPicks, preview: AccountMappingPreview): MappingPicks {
  const kept: MappingPicks = {};
  for (const p of choosable(preview)) {
    const pick = picks[p.providerAccountId];
    if (pick && p.candidates.some((c) => c.accountId === pick.accountId))
      kept[p.providerAccountId] = pick;
  }
  return kept;
}

/** What stops the commit, as plain sentences. Empty means ready. */
export function mappingProblems(preview: AccountMappingPreview, picks: MappingPicks): string[] {
  const problems: string[] = [];
  const seen = new Map<string, number>();
  let count = 0;
  for (const p of choosable(preview)) {
    const pick = picks[p.providerAccountId];
    if (!pick) continue;
    count += 1;
    seen.set(pick.accountId, (seen.get(pick.accountId) ?? 0) + 1);
    const c = p.candidates.find((x) => x.accountId === pick.accountId);
    if (!isLocalDate(pick.syncFrom)) problems.push(`Pick the day "${p.name}" starts on.`);
    else if (c?.earliestSyncFrom && pick.syncFrom < c.earliestSyncFrom)
      problems.push(
        `"${c.name}" already has entries up to the day before ${fileDate(c.earliestSyncFrom)}, so "${p.name}" can start on ${fileDate(c.earliestSyncFrom)} at the earliest.`,
      );
  }
  if ([...seen.values()].some((n) => n > 1))
    problems.push('Each of your accounts can take over one bank account only.');
  if (count > MAX_MAPPINGS)
    problems.push(`At most ${MAX_MAPPINGS} accounts can be attached at once.`);
  return problems;
}

/** The commit's mappings, in the order the Worker listed the accounts. */
export function mappingsOf(
  preview: AccountMappingPreview,
  picks: MappingPicks,
): AccountMappingChoice[] {
  const out: AccountMappingChoice[] = [];
  for (const p of choosable(preview)) {
    const pick = picks[p.providerAccountId];
    if (pick)
      out.push({
        providerAccountId: p.providerAccountId,
        accountId: pick.accountId,
        syncFrom: pick.syncFrom,
      });
  }
  return out;
}
