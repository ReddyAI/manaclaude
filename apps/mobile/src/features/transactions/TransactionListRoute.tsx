import { useLocalSearchParams } from 'expo-router';
import { useSettings } from '../../data/settingsStore';
import { filterFromParams } from './filters';
import { TransactionsScreen } from './TransactionsScreen';

/**
 * /transactions/list?...: the transactions behind a chart, a total or an
 * insight, made with `filterPath`. It is the Transactions list with that
 * filter on, so it can be searched, changed, selected and saved from there.
 */
export function TransactionListRoute() {
  const params = useLocalSearchParams<Record<string, string>>();
  const { displayCurrencyMode, primaryCurrency } = useSettings();
  const currency =
    displayCurrencyMode === 'USD' || displayCurrencyMode === 'INR'
      ? displayCurrencyMode
      : primaryCurrency;
  return (
    <TransactionsScreen
      // Another address is another list.
      key={JSON.stringify(params)}
      testID="screen-transaction-list"
      opened={{
        title: params.title || 'Transactions',
        filter: filterFromParams(params, currency),
      }}
    />
  );
}
