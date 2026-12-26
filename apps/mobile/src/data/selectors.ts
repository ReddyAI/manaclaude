import {
  buildTreatmentContext,
  reviewer,
  sharedCosts,
  todayLocal,
  type Account,
  type CardRewards,
  type Category,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type Merchant,
  type Reviewer,
  type Settings,
  type SharedCosts,
  type Transaction,
  type TransferLink,
  type TreatmentContext,
} from '@manaclaude/shared';
import { memoOn } from './memo';
import { moneyBackLookups, type MoneyBackLookups } from './moneyBack';
import { useSettings } from './settingsStore';
import { useFinanceSelector } from './store';

export interface Lookups {
  accountsById: ReadonlyMap<string, Account>;
  categoriesById: ReadonlyMap<string, Category>;
  merchantsById: ReadonlyMap<string, Merchant>;
  linksById: ReadonlyMap<string, TransferLink>;
  transactionsById: ReadonlyMap<string, Transaction>;
  treatment: TreatmentContext;
  /** People you share costs with, the purchases divided with them and who owes what. */
  shared: SharedCosts;
  /** Offers, refunds and cash back, and the purchases they came back for. */
  moneyBack: MoneyBackLookups;
  /** Which entries need a look and why, and which the app filed by itself. */
  review: Reviewer;
}

/** Kept with the list it was made from, so a change to transactions leaves the categories' map alone. */
function byId<T extends { id: string }>(list: readonly T[]): ReadonlyMap<string, T> {
  return memoOn(list, 'byId', null, () => new Map(list.map((x) => [x.id, x])));
}

/** What decides which entries need a look, besides the entries. */
export type ReviewRules = Pick<Settings, 'sharing' | 'askAbout' | 'aiEnabled'>;

export function buildLookups(
  data: FinanceDataset,
  policies = data.settings.moneyPolicies,
  cardRewards: Readonly<Record<Id, CardRewards>> | undefined = data.settings.cardRewards,
  rules: ReviewRules = data.settings,
  today: LocalDate = todayLocal(),
): Lookups {
  const transactionsById = byId(data.transactions);
  const treatment = buildTreatmentContext(policies, data.categories, data.transferLinks, {
    transactions: data.transactions,
    ...(data.moneyBack ? { moneyBack: data.moneyBack } : {}),
    ...(cardRewards ? { cardRewards } : {}),
  });
  const maps = {
    accountsById: byId(data.accounts),
    categoriesById: byId(data.categories),
    merchantsById: byId(data.merchants),
    linksById: byId(data.transferLinks),
    transactionsById,
    treatment,
    shared: memoOn(data.transactions, 'shared', data.tags, () =>
      sharedCosts(data.transactions, data.tags),
    ),
    moneyBack: moneyBackLookups(data, transactionsById, treatment, cardRewards),
  };
  return { ...maps, review: buildReviewer(data, maps, rules, today) };
}

const buildReviewer = (
  data: FinanceDataset,
  maps: Omit<Lookups, 'review'>,
  { sharing, askAbout, aiEnabled }: ReviewRules,
  today: LocalDate,
): Reviewer =>
  reviewer({
    transactions: data.transactions,
    accounts: maps.accountsById,
    categories: maps.categoriesById,
    links: maps.linksById,
    shared: maps.shared,
    moneyBack: maps.moneyBack,
    ...(sharing ? { sharing } : {}),
    ...(askAbout ? { askAbout } : {}),
    aiSorts: aiEnabled,
    today,
  });

interface Rules {
  counting: Pick<Settings, 'moneyPolicies' | 'cardRewards'>;
  review: ReviewRules;
  today: LocalDate;
}

/** The totals don't hang on what is asked, so they stay as they are when only that changes. */
const lookupsUnder = (data: FinanceDataset, rules: Rules): Lookups => {
  const { counting, review, today } = rules;
  const base = memoOn(data, 'lookups', counting, () =>
    buildLookups(data, counting.moneyPolicies, counting.cardRewards, review, today),
  );
  return memoOn(base, 'reviewed', rules, () => ({
    ...base,
    review: buildReviewer(data, base, review, today),
  }));
};

/** Id maps and the report-treatment context, using the user's money policies. Shared by every screen. */
export function useLookups(): Lookups {
  const { moneyPolicies, cardRewards, sharing, askAbout, aiEnabled } = useSettings();
  const today = todayLocal();
  // One object that stands for all of them, for as long as none changes.
  const counting = memoOn(moneyPolicies, 'withRewards', cardRewards, () => ({
    moneyPolicies,
    cardRewards,
  }));
  const rules = memoOn(counting, `review|${askAbout}|${aiEnabled}|${today}`, sharing, () => ({
    counting,
    review: { sharing, askAbout, aiEnabled },
    today,
  }));
  return useFinanceSelector(lookupsUnder, rules);
}

/** Today's date on this device ("2026-11-04"). */
export function useToday(): string {
  return todayLocal();
}
