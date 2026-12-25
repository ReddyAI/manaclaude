import {
  buildTreatmentContext,
  sharedCosts,
  todayLocal,
  type Account,
  type Category,
  type FinanceDataset,
  type Merchant,
  type SharedCosts,
  type Transaction,
  type TransferLink,
  type TreatmentContext,
} from '@manaclaude/shared';
import { memoOn } from './memo';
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
}

/** Kept with the list it was made from, so a change to transactions leaves the categories' map alone. */
function byId<T extends { id: string }>(list: readonly T[]): ReadonlyMap<string, T> {
  return memoOn(list, 'byId', null, () => new Map(list.map((x) => [x.id, x])));
}

export function buildLookups(
  data: FinanceDataset,
  policies = data.settings.moneyPolicies,
): Lookups {
  return {
    accountsById: byId(data.accounts),
    categoriesById: byId(data.categories),
    merchantsById: byId(data.merchants),
    linksById: byId(data.transferLinks),
    transactionsById: byId(data.transactions),
    treatment: buildTreatmentContext(policies, data.categories, data.transferLinks),
    shared: memoOn(data.transactions, 'shared', data.tags, () =>
      sharedCosts(data.transactions, data.tags),
    ),
  };
}

/** Id maps and the report-treatment context, using the user's money policies. Shared by every screen. */
export function useLookups(): Lookups {
  const { moneyPolicies } = useSettings();
  return useFinanceSelector(
    (d, policies) => memoOn(d, 'lookups', policies, () => buildLookups(d, policies)),
    moneyPolicies,
  );
}

/** Today's date on this device ("2026-11-04"). */
export function useToday(): string {
  return todayLocal();
}
