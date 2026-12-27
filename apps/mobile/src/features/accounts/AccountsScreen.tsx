import { router } from 'expo-router';
import { useState } from 'react';
import { IconButton } from '../../design/components/Button';
import { SegmentedControl } from '../../design/components/Controls';
import { Screen } from '../../design/components/Screen';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { CurrencyChip } from '../currency/CurrencyChip';
import { AccountsView } from './AccountsView';
import { ConnectionsView } from './ConnectionsView';

type Tab = 'accounts' | 'connections';

/**
 * Accounts: net worth and every account under it on the first tab; on the
 * second, how data gets in: the ways to add an account, and your logins.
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
          { value: 'connections', label: 'Connections' },
        ]}
      />
      {tab === 'accounts' ? (
        <AccountsView onOpenConnections={() => setTab('connections')} />
      ) : (
        <ConnectionsView />
      )}
    </Screen>
  );
}
