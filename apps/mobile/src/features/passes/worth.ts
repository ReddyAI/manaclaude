import { useEffect, useMemo } from 'react';
import {
  giftCardsWorth,
  type Account,
  type BalanceSnapshot,
  type CurrencyCode,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
  type Pass,
} from '@manaclaude/shared';
import { useBackendStatus } from '../../data/backend/status';
import { memoOn } from '../../data/memo';
import { useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { loadPasses, usePasses } from './passesStore';

/**
 * Gift cards in net worth. They are kept apart from the accounts, so where
 * the setting is on, net worth is worked out from the data with one more
 * account for each currency: what was left on the cards, day by day.
 */

const idOf = (currency: CurrencyCode) => `gift_cards_${currency}`;

function asAccount(currency: CurrencyCode, balance: MinorUnits, today: LocalDate): Account {
  const at = `${today}T00:00:00.000Z`;
  return {
    id: idOf(currency),
    name: `Gift cards (${currency})`,
    institutionName: null,
    type: 'other_asset',
    subtype: null,
    currency,
    balance,
    balanceAsOf: at,
    availableBalance: null,
    creditLimit: null,
    mask: null,
    connectionId: null,
    externalId: null,
    includeInNetWorth: true,
    hidden: false,
    isDefaultCash: false,
    interestRate: null,
    openedOn: null,
    createdAt: at,
    updatedAt: at,
  };
}

/** The data with the gift cards among its accounts. For net worth only: they aren't accounts. */
export function withGiftCards(
  data: FinanceDataset,
  passes: readonly Pass[],
  today: LocalDate,
): FinanceDataset {
  return memoOn(data, `withGiftCards|${today}`, passes, () => {
    const now = giftCardsWorth(passes, today);
    const readings: BalanceSnapshot[] = [];
    for (const date of new Set(data.balanceHistory.map((s) => s.date)))
      for (const [currency, balance] of giftCardsWorth(passes, date))
        readings.push({ accountId: idOf(currency), date, balance, currency });
    const currencies = new Set([...now.keys(), ...readings.map((r) => r.currency)]);
    return {
      ...data,
      accounts: [
        ...data.accounts,
        ...[...currencies].map((c) => asAccount(c, now.get(c) ?? 0, today)),
      ],
      balanceHistory: [...data.balanceHistory, ...readings],
    };
  });
}

/** What net worth is worked out from: your data, and your gift cards when they count. */
export function useWorth(): FinanceDataset {
  const data = useFinance();
  const today = useToday();
  const counted = useSettings().giftCardsInNetWorth === true;
  const live = useBackendStatus().mode === 'live';
  const { passes } = usePasses();
  const wanted = counted && live;
  useEffect(() => {
    if (wanted && passes === null) void loadPasses();
  }, [wanted, passes]);
  return useMemo(
    () => (wanted && passes ? withGiftCards(data, passes, today) : data),
    [data, passes, today, wanted],
  );
}
