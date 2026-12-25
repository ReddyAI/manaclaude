import { router } from 'expo-router';
import { useState } from 'react';
import { IconButton } from '../../design/components/Button';
import { SegmentedControl } from '../../design/components/Controls';
import { Screen } from '../../design/components/Screen';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { CurrencyChip } from '../currency/CurrencyChip';
import { AccountsView } from './AccountsView';
import { ConnectorsView } from './ConnectorsView';

type Tab = 'accounts' | 'connectors';

/**
 * Accounts: net worth and every account under it on the first tab; on the
 * second, how data gets in (your logins, and every connector with its status
 * and free slots).
 */
export function AccountsScreen() {
  const [tab, setTab] = useState<Tab>('accounts');
  const refreshControl = useRefreshControl();
  return (
    <Screen
      title="Accounts"
      tab="accounts"
      actions={
        <>
          <CurrencyChip />
          <IconButton
            icon="plus"
            accessibilityLabel="Add account"
            onPress={() => router.push('/link')}
            testID="add-account"
          />
        </>
      }
      refreshControl={refreshControl}
      testID="screen-accounts"
    >
      <SegmentedControl
        accessibilityLabel="Show"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'accounts', label: 'Accounts' },
          { value: 'connectors', label: 'Connectors' },
        ]}
      />
      {tab === 'accounts' ? (
        <AccountsView onOpenConnectors={() => setTab('connectors')} />
      ) : (
        <ConnectorsView />
      )}
    </Screen>
  );
}
