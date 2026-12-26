import type { Category } from '../model/category';
import type { Id, LocalDate, MinorUnits } from '../model/common';
import type { MoneyPolicies } from '../model/settings';
import type { CardRewards, MoneyBack, MoneyBackKind } from '../model/moneyBack';
import { ACTIVE_MONEY_BACK_STATUSES } from '../model/moneyBack';
import type { Transaction, TransferLink, TransferLinkKind } from '../model/transaction';
import { ACTIVE_TRANSFER_LINK_STATUSES } from '../model/transaction';
import { estimateCashBack } from './cashBack';

/**
 * How one transaction counts in spending and income reports. This is the one
 * place that decides it, so the dashboard, budgets, recaps and the MCP server
 * all agree (research/sure/rea.md checks 1 and 5).
 */
export type ReportTreatment =
  | { kind: 'spending'; reason: TreatmentReason }
  | { kind: 'income'; reason: TreatmentReason }
  | { kind: 'excluded'; reason: TreatmentReason };

export type TreatmentReason =
  | 'excluded_by_user'
  | 'split_parent'
  | 'pending_excluded'
  | 'linked_transfer'
  | 'transfer'
  | 'card_payment'
  | 'loan_principal'
  | 'investment_contribution'
  | 'transfer_category'
  | 'purchase'
  | 'refund'
  | 'refund_as_income'
  /** Came back for a purchase, and lowers what that one cost. */
  | 'money_back'
  /** Cash back taken out of a card. It came off the purchases, or was only shown there. */
  | 'cash_back'
  | 'income'
  | 'zero';

export interface TreatmentContext {
  policies: MoneyPolicies;
  categoriesById: ReadonlyMap<Id, Category>;
  transferLinksById: ReadonlyMap<Id, TransferLink>;
  /** Where money that came back counts, by the id of its entry. */
  moneyBackById?: ReadonlyMap<Id, MoneyBackPlace>;
  /** Cash back that comes off a purchase, by the id of the entry it comes off. Only when switched on. */
  cashBackById?: ReadonlyMap<Id, MinorUnits>;
}

/** The purchase some money came back for, as far as counting it goes. */
export interface MoneyBackPlace {
  kind: MoneyBackKind;
  /** Null for cash back that was taken out of a card. */
  purchaseId: Id | null;
  /** False when the purchase itself is in no report. Then the money back isn't either. */
  counts: boolean;
  date: LocalDate;
  /** What it lowers: the purchase or, of a split one, the lines that are yours, the biggest first. */
  lines: readonly { id: Id; categoryId: Id | null }[];
}

/** What it takes to count money that came back under its purchase. */
export interface MoneyBackBooks {
  moneyBack?: readonly MoneyBack[];
  /** With every purchase in `moneyBack` and the lines of a split one; for cash back, all of the card's. */
  transactions: readonly Transaction[];
  cardRewards?: Readonly<Record<Id, CardRewards>>;
}

export function buildTreatmentContext(
  policies: MoneyPolicies,
  categories: readonly Category[],
  transferLinks: readonly TransferLink[],
  books?: MoneyBackBooks,
): TreatmentContext {
  const ctx: TreatmentContext = {
    policies,
    categoriesById: new Map(categories.map((c) => [c.id, c])),
    transferLinksById: new Map(transferLinks.map((l) => [l.id, l])),
  };
  if (!books) return ctx;
  const { moneyBack = [], transactions, cardRewards } = books;
  const lines = linesOf(moneyBack, transactions, policies.cashBack === 'reduce_category');
  return {
    ...ctx,
    moneyBackById: placesOf(moneyBack, lines, ctx),
    ...(policies.cashBack === 'reduce_category' && cardRewards
      ? {
          cashBackById: cashBackOff(estimateCashBack(transactions, cardRewards, books), lines, ctx),
        }
      : {}),
  };
}

/** Entries that something is looked up for, by id, and the lines of the split ones. */
interface Lines {
  wholes: ReadonlyMap<Id, Transaction>;
  byWhole: ReadonlyMap<Id, Transaction[]>;
}

function linesOf(
  moneyBack: readonly MoneyBack[],
  transactions: readonly Transaction[],
  all: boolean,
): Lines {
  const wanted = new Set(moneyBack.map((m) => m.purchaseId));
  const wholes = new Map<Id, Transaction>();
  const byWhole = new Map<Id, Transaction[]>();
  if (!all && wanted.size === 0) return { wholes, byWhole };
  for (const t of transactions) {
    if (t.splitParentId === null) {
      if (all || wanted.has(t.id)) wholes.set(t.id, t);
    } else if (all || wanted.has(t.splitParentId)) {
      const list = byWhole.get(t.splitParentId);
      if (list) list.push(t);
      else byWhole.set(t.splitParentId, [t]);
    }
  }
  return { wholes, byWhole };
}

/** The parts of a purchase that count as your spending, the biggest one first. */
function ownLines(whole: Transaction, lines: Lines, ctx: TreatmentContext): Transaction[] {
  const parts = whole.isSplitParent ? (lines.byWhole.get(whole.id) ?? []) : [whole];
  return parts
    .filter((t) => t.amount < 0 && reportTreatment(t, ctx).kind === 'spending')
    .sort((a, b) => a.amount - b.amount || a.id.localeCompare(b.id));
}

function placesOf(
  moneyBack: readonly MoneyBack[],
  lines: Lines,
  ctx: TreatmentContext,
): ReadonlyMap<Id, MoneyBackPlace> {
  const places = new Map<Id, MoneyBackPlace>();
  for (const m of moneyBack) {
    if (m.creditId === null || !ACTIVE_MONEY_BACK_STATUSES.includes(m.status)) continue;
    const whole = m.purchaseId === null ? null : lines.wholes.get(m.purchaseId);
    // Its purchase isn't here, so it counts as any other money that comes in.
    if (whole === undefined) continue;
    const own = whole === null ? [] : ownLines(whole, lines, ctx);
    places.set(m.creditId, {
      kind: m.kind,
      purchaseId: m.purchaseId,
      counts: own.length > 0,
      date: whole?.date ?? '',
      lines: own.map((t) => ({ id: t.id, categoryId: t.categoryId })),
    });
  }
  return places;
}

/** Cash back is yours alone, so all of it comes off your own biggest line. */
function cashBackOff(
  estimates: ReadonlyMap<Id, MinorUnits>,
  lines: Lines,
  ctx: TreatmentContext,
): ReadonlyMap<Id, MinorUnits> {
  const off = new Map<Id, MinorUnits>();
  for (const [id, amount] of estimates) {
    const whole = lines.wholes.get(id);
    const line = whole && ownLines(whole, lines, ctx)[0];
    if (line) off.set(line.id, amount);
  }
  return off;
}

/** The purchase an entry came back for; undefined for everything else. A line of a split refund goes with it. */
export function moneyBackPlace(
  txn: Transaction,
  ctx: Pick<TreatmentContext, 'moneyBackById'>,
): MoneyBackPlace | undefined {
  if (txn.amount <= 0 || !ctx.moneyBackById) return undefined;
  return ctx.moneyBackById.get(txn.splitParentId ?? txn.id);
}

/**
 * The line of the purchase that this money comes off. A refund that was split
 * goes by its own lines where the purchase has the same ones; everything else
 * comes off the biggest.
 */
export function moneyBackLine(
  txn: Transaction,
  ctx: Pick<TreatmentContext, 'moneyBackById'>,
): { id: Id; categoryId: Id | null } | undefined {
  const lines = moneyBackPlace(txn, ctx)?.lines;
  return lines && (lines.find((l) => l.categoryId === txn.categoryId) ?? lines[0]);
}

/** The day, category and amount an entry counts under in reports. */
export interface CountsUnder {
  date: LocalDate;
  categoryId: Id | null;
  amount: MinorUnits;
}

/**
 * Where an entry counts. Nearly always that is its own day and category. Money
 * that came back counts in the month and category of its purchase, at that
 * day's exchange rate, and cash back that is switched on comes off the
 * purchase. Everything that adds up by month or category goes by this.
 */
export function countsUnder(txn: Transaction, ctx: TreatmentContext): CountsUnder {
  if (txn.amount > 0) {
    const line = moneyBackLine(txn, ctx);
    if (!line || txn.kind !== 'regular') return txn;
    const { date } = moneyBackPlace(txn, ctx)!;
    return { date, categoryId: line.categoryId, amount: txn.amount };
  }
  const cashBack = ctx.cashBackById?.get(txn.id);
  if (!cashBack) return txn;
  return { date: txn.date, categoryId: txn.categoryId, amount: txn.amount + cashBack };
}

/** Which money policy governs a linked pair of this kind. */
export function linkPolicy(kind: TransferLinkKind, policies: MoneyPolicies): 'exclude' | 'count' {
  switch (kind) {
    case 'card_payment':
      return policies.cardPayments;
    case 'investment_contribution':
      return policies.investmentContributions;
    case 'loan_payment':
      return policies.loanPrincipal;
    case 'transfer':
    case 'atm_withdrawal':
      return policies.transfers;
  }
}

const LINK_REASON: Record<TransferLinkKind, TreatmentReason> = {
  transfer: 'transfer',
  atm_withdrawal: 'transfer',
  card_payment: 'card_payment',
  investment_contribution: 'investment_contribution',
  loan_payment: 'loan_principal',
};

function countedKind(txn: Transaction, reason: TreatmentReason): ReportTreatment {
  return txn.amount < 0 ? { kind: 'spending', reason } : { kind: 'income', reason };
}

export function reportTreatment(txn: Transaction, ctx: TreatmentContext): ReportTreatment {
  const { policies } = ctx;
  if (txn.excluded) return { kind: 'excluded', reason: 'excluded_by_user' };
  if (txn.isSplitParent) return { kind: 'excluded', reason: 'split_parent' };
  if (txn.pending && policies.pendingTransactions === 'exclude') {
    return { kind: 'excluded', reason: 'pending_excluded' };
  }
  if (txn.amount === 0) return { kind: 'excluded', reason: 'zero' };

  // Linked pairs are excluded from spending and income everywhere, unless the
  // policy for that kind of link says "count": then the side where money left
  // counts as spending and the receiving side stays out (it isn't income).
  if (txn.transferLinkId) {
    const link = ctx.transferLinksById.get(txn.transferLinkId);
    if (link && ACTIVE_TRANSFER_LINK_STATUSES.includes(link.status)) {
      const policy = linkPolicy(link.kind, policies);
      if (policy === 'count' && link.outTransactionId === txn.id) {
        return { kind: 'spending', reason: LINK_REASON[link.kind] };
      }
      return { kind: 'excluded', reason: 'linked_transfer' };
    }
  }

  switch (txn.kind) {
    case 'transfer':
      return policies.transfers === 'exclude'
        ? { kind: 'excluded', reason: 'transfer' }
        : countedKind(txn, 'transfer');
    case 'card_payment':
      return policies.cardPayments === 'exclude'
        ? { kind: 'excluded', reason: 'card_payment' }
        : countedKind(txn, 'card_payment');
    case 'loan_payment':
      return policies.loanPrincipal === 'exclude'
        ? { kind: 'excluded', reason: 'loan_principal' }
        : countedKind(txn, 'loan_principal');
    case 'investment_contribution':
      return policies.investmentContributions === 'exclude'
        ? { kind: 'excluded', reason: 'investment_contribution' }
        : countedKind(txn, 'investment_contribution');
    case 'regular':
      break;
  }

  // Money back goes the way of its purchase, whatever category it came with.
  const back = moneyBackPlace(txn, ctx);
  if (back)
    return back.counts
      ? { kind: 'spending', reason: 'money_back' }
      : { kind: 'excluded', reason: back.purchaseId === null ? 'cash_back' : 'money_back' };

  const category = txn.categoryId ? ctx.categoriesById.get(txn.categoryId) : undefined;
  if (category?.kind === 'transfer') return { kind: 'excluded', reason: 'transfer_category' };

  if (txn.amount < 0) return { kind: 'spending', reason: 'purchase' };

  // Money in. A positive amount in an expense category is a refund.
  if (category?.kind === 'expense') {
    return policies.refunds === 'reduce_category'
      ? { kind: 'spending', reason: 'refund' }
      : { kind: 'income', reason: 'refund_as_income' };
  }
  return { kind: 'income', reason: 'income' };
}

/**
 * Spending contribution of a transaction: positive for a purchase, negative
 * for a refund, 0 when it doesn't count as spending.
 */
export function spendingAmount(txn: Transaction, ctx: TreatmentContext): MinorUnits {
  const t = reportTreatment(txn, ctx);
  return t.kind === 'spending' ? -countsUnder(txn, ctx).amount : 0;
}

/** Income contribution: positive for income, 0 otherwise. */
export function incomeAmount(txn: Transaction, ctx: TreatmentContext): MinorUnits {
  const t = reportTreatment(txn, ctx);
  return t.kind === 'income' ? txn.amount : 0;
}

/**
 * Entries picked by day, account or shop, with the money that came back for
 * them, whenever that was, and without what came back for others. So a total
 * of November holds the refund of December for a purchase in November.
 */
export function withMoneyBack(
  rows: readonly Transaction[],
  /** Every entry that is linked to a purchase, and the lines of a split one. */
  credits: readonly Transaction[],
  ctx: Pick<TreatmentContext, 'moneyBackById'>,
): Transaction[] {
  if (!ctx.moneyBackById?.size) return [...rows];
  const ids = new Set(rows.map((t) => t.id));
  const isTheirs = (t: Transaction) => {
    const line = moneyBackLine(t, ctx);
    return line !== undefined && ids.has(line.id);
  };
  return [
    ...rows.filter((t) => moneyBackLine(t, ctx) === undefined || isTheirs(t)),
    ...credits.filter((t) => !ids.has(t.id) && isTheirs(t)),
  ];
}

/**
 * What came back for each purchase as reports count it, by the id of the whole:
 * without an entry you left out of reports, or that turned out to be a transfer.
 */
export function moneyBackByPurchase(
  /** Entries that are linked to a purchase, with the lines of a split one. */
  credits: readonly Transaction[],
  ctx: TreatmentContext,
): ReadonlyMap<Id, MinorUnits> {
  const back = new Map<Id, MinorUnits>();
  for (const t of credits) {
    const purchaseId = moneyBackPlace(t, ctx)?.purchaseId;
    if (!purchaseId || reportTreatment(t, ctx).reason !== 'money_back') continue;
    back.set(purchaseId, (back.get(purchaseId) ?? 0) + t.amount);
  }
  return back;
}

/** What came back for each purchase or line of one that counts, by its id. */
export function moneyBackByLine(
  transactions: readonly Transaction[],
  ctx: TreatmentContext,
): ReadonlyMap<Id, MinorUnits> {
  const back = new Map<Id, MinorUnits>();
  if (!ctx.moneyBackById?.size) return back;
  for (const t of transactions) {
    const line = moneyBackLine(t, ctx);
    if (!line || reportTreatment(t, ctx).reason !== 'money_back') continue;
    back.set(line.id, (back.get(line.id) ?? 0) + t.amount);
  }
  return back;
}
