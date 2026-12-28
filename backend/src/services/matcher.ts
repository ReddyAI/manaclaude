import {
  ACTIVE_TRANSFER_LINK_STATUSES,
  convertAmount,
  daysBetween,
  impliedRateOf,
  isVenmoId,
  personOn,
  relativeDifference,
  type Account,
  type Category,
  type FxRate,
  type Id,
  type Transaction,
  type TransferLink,
  type TransferLinkKind,
} from '@manaclaude/shared';
import { bulkInsertSpecs, runSpecs, type StatementSpec } from '../db/bulk';
import { selectAll } from '../db/table';
import {
  accountsTable,
  categoriesTable,
  fxRatesTable,
  transactionsTable,
  transferLinksTable,
} from '../db/tables';
import { newId, nowIso } from '../util/ids';
import { pairInOrder } from '../util/pairs';

/** Matching window and tolerance from the addendum. */
export const MATCH_MAX_DAYS = 5;
export const MATCH_FX_TOLERANCE = 0.02;
const TRANSFER_WORDS =
  /\b(transfer|xfer|trf|payment|pmt|autopay|zelle|ach|wise|remitly|remittance|neft|imps|rtgs|atm|cash withdrawal|deposit|thank you)\b/i;

export interface MatchCandidate {
  out: Transaction;
  in: Transaction;
  kind: TransferLinkKind;
  score: number;
  impliedRate: number;
}

export interface MatchPlan {
  auto: MatchCandidate[];
  suggested: MatchCandidate[];
}

function eligible(t: Transaction): boolean {
  return (
    !t.isSplitParent &&
    !t.splitParentId &&
    !t.excluded &&
    !t.pending &&
    t.transferLinkId === null &&
    // A friend paying you back is not money from another account of yours.
    personOn(t) === null &&
    // Venmo's own file says which of its rows are transfers.
    (!isVenmoId(t.externalId) || t.kind === 'transfer') &&
    t.amount !== 0
  );
}

/**
 * A transfer from a Venmo file and the bank's line for it, which has Venmo in
 * its text. That is surer than amounts alone, so several of the same amount
 * pair up too, in the order of their dates.
 */
function venmoPairs(pool: readonly Transaction[], known: ReadonlySet<string>) {
  return pairInOrder(
    pool.filter((t) => isVenmoId(t.externalId)),
    pool.filter((t) => !isVenmoId(t.externalId) && /venmo/i.test(t.rawName)),
    (ours, banks) =>
      ours.accountId !== banks.accountId &&
      ours.currency === banks.currency &&
      ours.amount === -banks.amount &&
      Math.abs(daysBetween(ours.date, banks.date)) <= MATCH_MAX_DAYS &&
      !known.has(pairKey(ours, banks)),
  ).map(([ours, banks]) => (ours.amount < 0 ? ([ours, banks] as const) : ([banks, ours] as const)));
}

/** The same whichever of the two comes first. */
const pairKey = (a: Transaction, b: Transaction) =>
  a.amount < 0 ? `${a.id}>${b.id}` : `${b.id}>${a.id}`;

export function linkKind(
  outAcc: Account,
  inAcc: Account,
  out: Transaction,
  into: Transaction,
): TransferLinkKind {
  if (inAcc.type === 'credit_card') return 'card_payment';
  if (inAcc.type === 'loan' || inAcc.type === 'mortgage') return 'loan_payment';
  if (inAcc.type === 'brokerage' || inAcc.type === 'retirement') {
    return outAcc.type === 'brokerage' || outAcc.type === 'retirement'
      ? 'transfer'
      : 'investment_contribution';
  }
  if (inAcc.type === 'cash' || /\batm\b/i.test(out.rawName) || /\batm\b/i.test(into.rawName)) {
    return inAcc.type === 'cash' ? 'atm_withdrawal' : 'transfer';
  }
  return 'transfer';
}

/** A side the user put in a spending or income category is not a transfer. */
function userSaysNotTransfer(t: Transaction, categories: ReadonlyMap<Id, Category>): boolean {
  if (!t.userEditedFields.includes('categoryId') || !t.categoryId) return false;
  return categories.get(t.categoryId)?.kind !== 'transfer';
}

/**
 * Pairs money out of one account with money into another account of yours:
 * opposite signs, equal amounts (within 2% after FX for cross-currency pairs),
 * dates within 5 days. Memos with transfer words score higher. A pair with
 * exactly one candidate on both sides is linked automatically, and so is what
 * a Venmo file calls a transfer with the bank's line for it; anything else
 * becomes suggestions. Pairs already stored (including rejected ones) are
 * never proposed again.
 */
export function planTransferMatches(input: {
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  categories: readonly Category[];
  rates: readonly FxRate[];
  existingLinks: readonly TransferLink[];
}): MatchPlan {
  const accounts = new Map(input.accounts.map((a) => [a.id, a]));
  const categories = new Map(input.categories.map((c) => [c.id, c]));
  const knownPairs = new Set(
    input.existingLinks.map((l) => `${l.outTransactionId}>${l.inTransactionId}`),
  );
  const all = input.transactions.filter(
    (t) => eligible(t) && accounts.has(t.accountId) && !userSaysNotTransfer(t, categories),
  );
  const sure = venmoPairs(all, knownPairs).map(([out, into]): MatchCandidate => ({
    out,
    in: into,
    kind: linkKind(accounts.get(out.accountId)!, accounts.get(into.accountId)!, out, into),
    score: 1,
    impliedRate: 1,
  }));
  const settled = new Set(sure.flatMap((c) => [c.out.id, c.in.id]));
  const pool = all.filter((t) => !settled.has(t.id));
  const outs = pool.filter((t) => t.amount < 0);
  const ins = pool.filter((t) => t.amount > 0);
  const byOut = new Map<Id, MatchCandidate[]>();
  const byIn = new Map<Id, MatchCandidate[]>();
  const known = new Set<MatchCandidate>();
  for (const out of outs) {
    const outAcc = accounts.get(out.accountId)!;
    for (const into of ins) {
      if (into.accountId === out.accountId) continue;
      const days = Math.abs(daysBetween(out.date, into.date));
      if (days > MATCH_MAX_DAYS) continue;
      const inAcc = accounts.get(into.accountId)!;
      const words = TRANSFER_WORDS.test(out.rawName) || TRANSFER_WORDS.test(into.rawName);
      // Money into a card or loan without a payment word is more likely a refund
      // that happens to match a purchase elsewhere.
      const debtSide = ['credit_card', 'loan', 'mortgage', 'other_liability'].includes(inAcc.type);
      if (debtSide && !words) continue;
      let diff: number;
      if (out.currency === into.currency) {
        if (-out.amount !== into.amount) continue;
        diff = 0;
      } else {
        // Cross-currency pairs need a transfer word or an NRE/NRO-style account to be considered.
        const remittanceAccount = ['nre', 'nro', 'fcnr'].includes(String(inAcc.subtype ?? ''));
        if (!words && !remittanceAccount) continue;
        const converted = convertAmount(-out.amount, out.currency, into.currency, input.rates, {
          mode: 'on',
          date: out.date,
        });
        if (converted === null) continue;
        diff = relativeDifference(converted, into.amount);
        if (diff > MATCH_FX_TOLERANCE) continue;
      }
      const key = `${out.id}>${into.id}`;
      const candidate: MatchCandidate = {
        out,
        in: into,
        kind: linkKind(outAcc, inAcc, out, into),
        score: Math.max(0, Math.min(1, 0.8 - days * 0.05 - diff * 5 + (words ? 0.2 : 0))),
        impliedRate: impliedRateOf(out.amount, out.currency, into.amount, into.currency),
      };
      // Known pairs still count towards ambiguity but are never re-proposed.
      byOut.set(out.id, [...(byOut.get(out.id) ?? []), candidate]);
      byIn.set(into.id, [...(byIn.get(into.id) ?? []), candidate]);
      if (knownPairs.has(key)) known.add(candidate);
    }
  }
  const auto = sure;
  const suggested: MatchCandidate[] = [];
  for (const list of byOut.values()) {
    const fresh = list.filter((c) => !known.has(c));
    if (fresh.length === 0) continue;
    const onlyOne = list.length === 1 && (byIn.get(list[0]!.in.id)?.length ?? 0) === 1;
    if (onlyOne) auto.push(fresh[0]!);
    else suggested.push(...fresh);
  }
  return { auto, suggested };
}

export interface MatchRunResult {
  linked: number;
  suggested: number;
}

/**
 * Runs the matcher against D1 and writes its decisions. Safe to run any
 * number of times: the unique indexes on transfer_links stop a second active
 * link for a transaction and a second row for the same pair.
 */
export async function runTransferMatcher(db: D1Database): Promise<MatchRunResult> {
  const { linked, suggested } = await matchTransfers(db);
  return { linked, suggested };
}

/** The same, with what was read for it. */
export async function matchTransfers(db: D1Database): Promise<
  MatchRunResult & {
    /** What it went through, without what it linked, for the next one to look at. */
    loaded: { transactions: Transaction[]; accounts: Account[]; categories: Category[] };
  }
> {
  const [transactions, accounts, categories, rates, existingLinks] = await Promise.all([
    selectAll(
      db,
      transactionsTable,
      // Money that came back for a purchase is no transfer.
      `transfer_link_id IS NULL AND id NOT IN (SELECT credit_id FROM money_back
        WHERE status IN ('auto', 'confirmed') AND credit_id IS NOT NULL)`,
    ),
    selectAll(db, accountsTable),
    selectAll(db, categoriesTable),
    selectAll(db, fxRatesTable),
    selectAll(db, transferLinksTable),
  ]);
  const plan = planTransferMatches({ transactions, accounts, categories, rates, existingLinks });
  const now = nowIso();
  // Multi-row writes: three queries at most, however many links (Free plan query limit).
  // The unique indexes (one active link per side, one row per pair) skip anything a
  // concurrent run stored first, and linkIdsSpec only points rows at links that exist.
  const autoLinks = plan.auto.map((c) => linkFromCandidate(c, 'auto', 'matcher', now));
  const suggestedLinks = plan.suggested.map((c) =>
    linkFromCandidate(c, 'suggested', 'matcher', now),
  );
  let linked = 0;
  if (autoLinks.length > 0) {
    const results = await runSpecs(db, [
      ...existingLinkSpecs(autoLinks),
      linkIdsSpec(autoLinks, now),
    ]);
    linked = results.slice(0, -1).reduce((n, r) => n + r.results.length, 0);
  }
  let suggested = 0;
  if (suggestedLinks.length > 0) {
    const results = await runSpecs(db, existingLinkSpecs(suggestedLinks));
    suggested = results.reduce((n, r) => n + r.results.length, 0);
  }
  const paired = new Set(autoLinks.flatMap((l) => [l.outTransactionId, l.inTransactionId]));
  return {
    linked,
    suggested,
    loaded: {
      transactions: transactions.filter((t) => !paired.has(t.id)),
      accounts,
      categories,
    },
  };
}

/**
 * Do not recreate links whose endpoints were deleted after the matching read.
 * Answers with the ids it saved: the changes D1 counts include those of triggers.
 */
export function existingLinkSpecs(links: TransferLink[]): StatementSpec[] {
  const fields = Object.keys(transferLinksTable.columns);
  const out = fields.indexOf('outTransactionId');
  const into = fields.indexOf('inTransactionId');
  const outAmount = fields.indexOf('outAmount');
  const inAmount = fields.indexOf('inAmount');
  return bulkInsertSpecs(transferLinksTable, links, 'ignore').map((s) => ({
    ...s,
    sql: s.sql.replace(
      'WHERE true',
      `WHERE EXISTS (SELECT 1 FROM transactions
      WHERE id = json_extract(value, '$[${out}]') AND amount = -json_extract(value, '$[${outAmount}]')
      AND is_split_parent = 0 AND split_parent_id IS NULL AND transfer_link_id IS NULL)
      AND EXISTS (SELECT 1 FROM transactions
      WHERE id = json_extract(value, '$[${into}]') AND amount = json_extract(value, '$[${inAmount}]')
      AND is_split_parent = 0 AND split_parent_id IS NULL AND transfer_link_id IS NULL)
      RETURNING id`,
    ),
  }));
}

export function linkFromCandidate(
  c: Pick<MatchCandidate, 'out' | 'in' | 'kind' | 'impliedRate'> & { score: number | null },
  status: TransferLink['status'],
  matchedBy: TransferLink['matchedBy'],
  now: string,
): TransferLink {
  return {
    id: newId('tl'),
    outTransactionId: c.out.id,
    inTransactionId: c.in.id,
    outAmount: Math.abs(c.out.amount),
    outCurrency: c.out.currency,
    inAmount: Math.abs(c.in.amount),
    inCurrency: c.in.currency,
    impliedRate: c.impliedRate,
    status,
    kind: c.kind,
    matchScore: c.score,
    matchedBy,
    createdAt: now,
    updatedAt: now,
  };
}

export function isActiveLink(link: TransferLink): boolean {
  return ACTIVE_TRANSFER_LINK_STATUSES.includes(link.status);
}

/**
 * Sets transfer_link_id on both sides of each link that is stored (a link the
 * unique indexes skipped sets nothing), in one statement.
 */
export function linkIdsSpec(
  links: readonly Pick<TransferLink, 'id' | 'outTransactionId' | 'inTransactionId'>[],
  now: string,
): StatementSpec {
  const sides = links.flatMap((l) => [
    [l.outTransactionId, l.id],
    [l.inTransactionId, l.id],
  ]);
  return {
    sql: `UPDATE transactions SET transfer_link_id = json_extract(j.value, '$[1]'), updated_at = ?1
      FROM json_each(?2) AS j
      WHERE transactions.id = json_extract(j.value, '$[0]')
        AND transactions.transfer_link_id IS NULL
        AND EXISTS (SELECT 1 FROM transfer_links l WHERE l.id = json_extract(j.value, '$[1]'))`,
    params: [now, JSON.stringify(sides)],
    rows: sides.length,
  };
}
