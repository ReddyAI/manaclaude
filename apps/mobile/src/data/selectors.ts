import {
  buildTreatmentContext,
  sharedCosts,
  todayLocal,
  type Account,
  type CardRewards,
  type Category,
  type FinanceDataset,
  type Id,
  type Merchant,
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
}

/** Kept with the list it was made from, so a change to transactions leaves the categories' map alone. */
function byId<T extends { id: string }>(list: readonly T[]): ReadonlyMap<string, T> {
  return memoOn(list, 'byId', null, () => new Map(list.map((x) => [x.id, x])));
}

export function buildLookups(
  data: FinanceDataset,
  policies = data.settings.moneyPolicies,
  cardRewards: Readonly<Record<Id, CardRewards>> | undefined = data.settings.cardRewards,
): Lookups {
  const transactionsById = byId(data.transactions);
  const treatment = buildTreatmentContext(policies, data.categories, data.transferLinks, {
    transactions: data.transactions,
    ...(data.moneyBack ? { moneyBack: data.moneyBack } : {}),
    ...(cardRewards ? { cardRewards } : {}),
  });
  return {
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
}

type Rules = Pick<Settings, 'moneyPolicies' | 'cardRewards'>;

const lookupsUnder = (data: FinanceDataset, rules: Rules): Lookups =>
  memoOn(data, 'lookups', rules, () => buildLookups(data, rules.moneyPolicies, rules.cardRewards));

/** Id maps and the report-treatment context, using the user's money policies. Shared by every screen. */
export function useLookups(): Lookups {
  const { moneyPolicies, cardRewards } = useSettings();
  // One object that stands for both, for as long as neither changes.
  const rules = memoOn(moneyPolicies, 'withRewards', cardRewards, () => ({
    moneyPolicies,
    cardRewards,
  }));
  return useFinanceSelector(lookupsUnder, rules);
}

/** Today's date on this device ("2026-11-04"). */
export function useToday(): string {
  return todayLocal();
}
