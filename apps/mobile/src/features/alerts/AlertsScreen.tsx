import { formatShortDate, type Alert, type Transaction } from '@manaclaude/shared';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Badge, type BadgeTone } from '../../design/components/Controls';
import { Banner, EmptyState } from '../../design/components/Decor';
import { Divided, HStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBills } from '../../data/bills';
import { useLookups, useToday } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { ShowOlder } from '../../data/backend/ShowOlder';
import { setReviewed } from '../transactions/actions';
import { questionOf } from '../transactions/reviewQueue';
import { dismiss, loadAlerts, loadMoreAlerts } from './alertsStore';
import { DismissedAlerts } from './DismissedAlerts';
import { useShownAlerts } from './shownAlerts';

const KIND: Record<string, { label: string; tone: BadgeTone; amount: string }> = {
  duplicate: { label: 'Possible duplicate', tone: 'pending', amount: 'Charged' },
  unusual: { label: 'Unusual charge', tone: 'spending', amount: 'Charged' },
  price_increase: { label: 'Price went up', tone: 'accent', amount: 'More than before' },
  money_back: { label: 'Money still to come', tone: 'pending', amount: 'Expected' },
  backup: { label: 'No new backup', tone: 'pending', amount: 'Amount' },
};
/** A type this version of the app does not know yet still shows, with the Worker's message. */
const OTHER = { label: 'Alert', tone: 'neutral' as BadgeTone, amount: 'Amount' };

export function alertKind(type: string) {
  return KIND[type] ?? OTHER;
}

/**
 * Alerts the Worker raised: a charge that looks doubled, one far above the
 * usual for its merchant, a subscription that went up. Read-only apart from
 * Dismiss. The list is GET /v1/alerts (not yet dismissed, newest first).
 */
export function AlertsScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { alerts, loading, error, dismissing, nextCursor, loadingMore } = useShownAlerts();
  const lookups = useLookups();
  const today = useToday();
  const { items: bills } = useBills();
  const { theme } = useUnistyles();
  const [pulling, setPulling] = useState(false);

  useEffect(() => {
    if (ready) void loadAlerts();
  }, [ready, config.scope]);

  if (!ready) {
    return (
      <Screen title="Alerts" back="/" width="narrow" testID="screen-alerts">
        <NeedsBackend why="Alerts come from your backend." />
      </Screen>
    );
  }

  /** The review list has the same question, unless the category is one as well. */
  const letGo = async (a: Alert, txn: Transaction | undefined) => {
    const question = txn?.categoryId ? questionOf(txn, lookups)?.reason : undefined;
    const same = a.type === 'duplicate' ? 'twice' : a.type === 'unusual' ? 'amount' : null;
    if ((await dismiss(a.id)) && txn && question && question === same) setReviewed(txn.id, true);
  };

  const row = (a: Alert) => {
    const kind = alertKind(a.type);
    const txn = a.transactionId ? lookups.transactionsById.get(a.transactionId) : undefined;
    const account = txn ? lookups.accountsById.get(txn.accountId) : undefined;
    const bill = bills.find((r) => r.id === a.recurringId);
    const busy = dismissing.includes(a.id);
    return (
      <View key={a.id} style={styles.row} testID={`alert-${a.id}`}>
        <HStack gap="sm" justify="space-between" align="center">
          <Badge label={kind.label} tone={kind.tone} />
          <Text variant="caption" tone="muted">
            {formatShortDate(a.createdAt.slice(0, 10), today)}
          </Text>
        </HStack>
        <Text variant="body">{a.message}</Text>
        {a.amount !== null && a.currency ? (
          <HStack gap="xs" align="baseline">
            <Text variant="caption" tone="muted">
              {kind.amount}
            </Text>
            <Amount amount={a.amount} currency={a.currency} size="small" align="left" />
          </HStack>
        ) : null}
        {txn ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {[txn.name || txn.rawName, formatShortDate(txn.date, today), account?.name]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        ) : a.transactionId ? (
          <Text variant="caption" tone="faint" testID={`alert-no-transaction-${a.id}`}>
            Its transaction is not in the data loaded on this device, so it cannot be opened from
            here.
          </Text>
        ) : null}
        <HStack gap="sm" wrap>
          {txn ? (
            <Button
              label="See the transaction"
              size="sm"
              variant="secondary"
              onPress={() =>
                router.push({ pathname: '/transactions/[id]', params: { id: txn.id } })
              }
              testID={`alert-open-${a.id}`}
            />
          ) : null}
          {a.recurringId ? (
            <Button
              label={bill ? 'See the bill' : 'See recurring'}
              size="sm"
              variant="secondary"
              onPress={() => router.navigate(bill ? `/recurring/${bill.id}` : '/recurring')}
              testID={`alert-recurring-${a.id}`}
            />
          ) : null}
          {a.type === 'backup' ? (
            <Button
              label="See Status"
              size="sm"
              variant="secondary"
              onPress={() => router.push('/status')}
              testID={`alert-status-${a.id}`}
            />
          ) : null}
          <Button
            label="Dismiss"
            size="sm"
            variant="ghost"
            loading={busy}
            onPress={() => void letGo(a, txn)}
            testID={`alert-dismiss-${a.id}`}
          />
        </HStack>
      </View>
    );
  };

  return (
    <Screen
      title="Alerts"
      back="/"
      actions={
        <IconButton
          icon="refresh-cw"
          accessibilityLabel="Reload alerts"
          onPress={() => void loadAlerts()}
          testID="alerts-reload"
        />
      }
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={theme.colors.accent}
          colors={[theme.colors.accent]}
          onRefresh={() => {
            setPulling(true);
            void loadAlerts().finally(() => setPulling(false));
          }}
        />
      }
      width="narrow"
      testID="screen-alerts"
    >
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="alerts-error">
            {error}
          </Text>
        </Banner>
      ) : null}
      {alerts === null ? (
        loading ? (
          <Text variant="caption" tone="muted" testID="alerts-loading">
            Loading...
          </Text>
        ) : null
      ) : alerts.length === 0 ? (
        <Card>
          <EmptyState
            icon="bell"
            title="No alerts"
            message="Your backend looks once a day for a charge that appears twice, one far above the usual for that merchant, and a subscription that went up. What it finds is listed here."
          />
        </Card>
      ) : (
        <>
          <Section
            title={`${alerts.length} ${alerts.length === 1 ? 'alert' : 'alerts'}`}
            titleTestID="alerts-count"
            foot="Each one is a hint to check, not a finding. A dismissed alert can be brought back from the list at the bottom."
            testID="alerts-list"
          >
            <Divided>{alerts.map(row)}</Divided>
          </Section>
          <ShowOlder
            more={nextCursor !== null}
            loading={loadingMore}
            onPress={() => void loadMoreAlerts()}
            testID="alerts-older"
          />
        </>
      )}
      {alerts !== null ? <DismissedAlerts /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    gap: theme.space.xs,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
  },
}));
