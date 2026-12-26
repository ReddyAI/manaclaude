import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  classifyAccountType,
  formatMoney,
  formatShortDate,
  todayLocal,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Badge } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { HStack, ListInset, VStack } from '../../design/components/Layout';
import { Button } from '../../design/components/Button';
import { List } from '../../design/components/List';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { isBalanceUnknown, manualBalanceOf } from '../../data/manualBalance';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { goBack } from '../../navigation/navigate';
import { CurrencyChip } from '../currency/CurrencyChip';
import { CashBackSection } from '../cashback/CashBackSection';
import { DebtSection } from '../debts/DebtSection';
import { DayHeader } from '../transactions/DayHeader';
import { groupByDay } from '../transactions/display';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { TransactionRow } from '../transactions/TransactionRow';
import { AccountEditSheet } from './AccountEditSheet';
import { isProviderAccount, readOnlyReason } from './accountEdit';
import { BalanceHero } from './BalanceHero';
import { connectionHealth, lastSyncText } from './health';
import { RemoveAccountSheet } from './RemoveAccountSheet';
import { TradebookSheet } from './TradebookSheet';
import { isSpendable, round } from '../insights/insights';
import { LowBalanceSheet } from '../insights/LowBalanceSheet';
import { isTradebookAccount } from './tradebook';

/** /accounts/<id>: one account's balance, connection health and its transactions. */
export function AccountDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const [open, setOpen] = useState<Transaction | null>(null);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [reminding, setReminding] = useState(false);
  const { lowBalances } = useSettings();
  const [removedNote, setRemovedNote] = useState<string | null>(null);
  const ready = isBackendReady(useBackendConfig());
  useBackendStatus();
  // Edits go to the Worker, so its data (not the sample data) must be on screen.
  const live = ready && canSaveToBackend();
  const account = data.accounts.find((a) => a.id === id);
  const connection = account?.connectionId
    ? data.connections.find((c) => c.id === account.connectionId)
    : undefined;
  const items = useMemo(
    () =>
      account
        ? groupByDay(
            data.transactions.filter((t) => t.accountId === account.id),
            lookups,
            today,
            { bothSides: true },
          )
        : [],
    [account, data.transactions, lookups, today],
  );

  if (!account) {
    return (
      <Screen
        title="Account"
        back="/accounts"
        backLabel="Back to accounts"
        actions={<CurrencyChip />}
        testID="screen-account"
      >
        <EmptyState
          icon="wallet"
          title={removedNote ? 'Account removed' : 'Account not found'}
          message={removedNote ?? undefined}
          actionLabel="Back to accounts"
          onAction={() => goBack('/accounts')}
        />
      </Screen>
    );
  }

  const health = connection ? connectionHealth(connection) : null;
  const manual = manualBalanceOf(account);
  const provider = isProviderAccount(account);
  const tradebook = live && isTradebookAccount(account, data.connections);
  const spendable = isSpendable(account) && !isBalanceUnknown(account);
  const low = lowBalances?.[account.id];

  return (
    <Screen
      title={account.name}
      subtitle={[account.institutionName, account.mask ? `••${account.mask}` : null]
        .filter(Boolean)
        .join(' · ')}
      back="/accounts"
      backLabel="Back to accounts"
      actions={<CurrencyChip />}
      scroll={false}
      width="narrow"
      testID="screen-account"
    >
      <ListInset>
        <List
          data={items}
          keyExtractor={(i) => i.key}
          getItemType={(i) => i.type}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.header}>
              <BalanceHero account={account} />
              <VStack gap="xxs">
                <HStack gap="sm">
                  {health && connection?.status !== 'healthy' ? (
                    <Badge label={health.label} tone={health.tone} />
                  ) : null}
                  <Text variant="caption" tone="muted">
                    {connection
                      ? lastSyncText(connection.lastSyncAt)
                      : 'Manual account, no connector'}
                  </Text>
                </HStack>
                {manual?.currentKnown ? (
                  <Text variant="caption" tone="muted" testID="account-balance-as-of">
                    {`Entered by hand, as of ${formatShortDate(account.balanceAsOf.slice(0, 10), todayLocal())}`}
                  </Text>
                ) : null}
                {manual?.openingBalance ? (
                  <Text variant="caption" tone="muted" testID="account-opening-balance">
                    {`Opening balance ${formatMoney(manual.openingBalance.amount, account.currency)} on ${formatShortDate(manual.openingBalance.date, todayLocal())}`}
                  </Text>
                ) : null}
                {provider ? (
                  <Text variant="caption" tone="muted" testID="account-read-only">
                    {readOnlyReason(account, data.connections)}
                  </Text>
                ) : live ? null : (
                  <Text variant="caption" tone="muted" testID="account-edit-needs-backend">
                    {ready
                      ? 'To edit or remove this account, pull down on Accounts to load your data from your backend first.'
                      : 'Accounts are edited and removed on your backend. Set it up in Settings, Backend.'}
                  </Text>
                )}
              </VStack>
              {tradebook || spendable || (live && !provider) ? (
                <HStack gap="sm" wrap>
                  {spendable ? (
                    <Button
                      label={
                        low === undefined
                          ? 'Low balance'
                          : `Low under ${round(low, account.currency)}`
                      }
                      icon="bell"
                      variant="secondary"
                      size="sm"
                      accessibilityLabel="Low balance reminder"
                      onPress={() => setReminding(true)}
                      testID="account-low-balance"
                    />
                  ) : null}
                  {tradebook ? (
                    <Button
                      label="Import past trades"
                      icon="file-up"
                      variant="secondary"
                      size="sm"
                      onPress={() => setImporting(true)}
                      testID="account-tradebook"
                    />
                  ) : null}
                  {live && !provider ? (
                    <>
                      <Button
                        label="Edit"
                        icon="pencil"
                        variant="secondary"
                        size="sm"
                        onPress={() => setEditing(true)}
                        testID="account-edit"
                      />
                      <Button
                        label="Remove"
                        variant="ghost"
                        size="sm"
                        onPress={() => setRemoving(true)}
                        testID="account-remove"
                      />
                    </>
                  ) : null}
                </HStack>
              ) : null}
              {classifyAccountType(account.type) === 'liability' ? (
                <DebtSection accountId={account.id} />
              ) : null}
              {account.type === 'credit_card' ? <CashBackSection account={account} /> : null}
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="list"
              title="No transactions"
              message="Nothing has been recorded here yet."
            />
          }
          renderItem={({ item }) =>
            item.type === 'header' ? (
              <DayHeader title={item.title} date={item.date} lookups={lookups} showTotal={false} />
            ) : (
              <TransactionRow row={item} lookups={lookups} onOpen={setOpen} signedTransfers />
            )
          }
        />
      </ListInset>
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
      <LowBalanceSheet account={reminding ? account : null} onClose={() => setReminding(false)} />
      {!provider && live ? (
        <>
          <AccountEditSheet
            accountId={account.id}
            visible={editing}
            onClose={() => setEditing(false)}
          />
          <RemoveAccountSheet
            accountId={account.id}
            visible={removing}
            onClose={() => setRemoving(false)}
            onRemoved={(note) => {
              setRemoving(false);
              setRemovedNote(note);
            }}
          />
        </>
      ) : null}
      {tradebook ? (
        <TradebookSheet
          accountId={account.id}
          visible={importing}
          onClose={() => setImporting(false)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  header: {
    gap: theme.space.sm,
    paddingTop: theme.space.md,
    paddingHorizontal: theme.space.lg,
  },
  listContent: { paddingBottom: rt.insets.bottom + theme.size.tabBarHeight + theme.space.xl },
}));
