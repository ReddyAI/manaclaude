import { CONNECTOR_REGISTRY, withSlotUsage } from '@manaclaude/connectors/registry';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Columns } from '../../design/components/Columns';
import { Badge } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useFinance } from '../../data/store';
import { ConnectionsCard } from '../link/ConnectionsCard';
import { CashAccountSheet } from './CashAccountSheet';
import { groupConnectors, KIND_LABEL, lastSyncText, type ConnectorSummary } from './health';
import { ManualAccountSheet } from './ManualAccountSheet';

/** How data gets in: the ways to add an account, your logins, then every connector there is. */
export function ConnectorsView() {
  const [adding, setAdding] = useState<'cash' | 'hand' | null>(null);
  return (
    <>
      <Columns
        sideFirst
        side={
          <>
            <Section title="Add an account">
              <ListRow
                title="Link a bank, card or broker"
                subtitle="Balances and transactions come in on their own"
                leading={<IconBadge icon="landmark" color="c1" />}
                onPress={() => router.push('/link')}
                showChevron
                testID="add-linked-account"
              />
              <ListRow
                title="Import a statement"
                subtitle="Monefy, Venmo or bank CSV, OFX, QFX, QIF or PDF"
                leading={<IconBadge icon="file-up" color="c5" />}
                onPress={() => router.push('/import')}
                showChevron
                testID="open-import"
              />
              <ListRow
                title="Add a cash account"
                subtitle="A wallet you keep count of"
                leading={<IconBadge icon="wallet" color="c10" />}
                onPress={() => setAdding('cash')}
                showChevron
                testID="add-cash-account"
              />
              <ListRow
                title="Add an account by hand"
                subtitle="A house, a car, a loan or a bank with no connector"
                leading={<IconBadge icon="home" color="c7" />}
                onPress={() => setAdding('hand')}
                showChevron
                testID="add-manual-account"
              />
            </Section>
            <ConnectionsCard />
          </>
        }
        main={<ConnectorList />}
      />
      <CashAccountSheet visible={adding === 'cash'} onClose={() => setAdding(null)} />
      <ManualAccountSheet visible={adding === 'hand'} onClose={() => setAdding(null)} />
    </>
  );
}

function connectorIcon(s: ConnectorSummary) {
  if (s.unavailableReason) return 'lock';
  const kinds = s.connector.kinds;
  if (kinds.includes('crypto')) return 'coins';
  if (kinds.includes('brokerage')) return 'trending-up';
  if (kinds.includes('property') || kinds.includes('vehicle')) return 'home';
  return 'building';
}

/**
 * Every connector from the registry (session D keeps it current) with its
 * status, free slots left and last sync. Unavailable ones are greyed out and
 * say why.
 */
function ConnectorList() {
  const data = useFinance();
  const registry = useMemo(
    () => withSlotUsage(data.connectorSlotsUsed, CONNECTOR_REGISTRY),
    [data.connectorSlotsUsed],
  );
  const groups = useMemo(
    () => groupConnectors(registry, data.connections),
    [registry, data.connections],
  );
  return (
    <>
      {groups.map(([kind, list], i) => (
        <Section
          key={kind}
          title={KIND_LABEL[kind] ?? kind}
          caption={
            i === 0
              ? 'For personal use only. On some of these a login is used up for good, so repair a broken one instead of removing it.'
              : undefined
          }
        >
          {list.map((s) => (
            <View key={s.connector.id} testID={`connector-${s.connector.id}`}>
              <ListRow
                title={s.connector.name}
                subtitle={s.unavailableReason ? 'Not available for personal use' : s.slots}
                trailingCaption={
                  s.unavailableReason || s.connections.length === 0
                    ? undefined
                    : lastSyncText(s.lastSyncAt)
                }
                leading={
                  <IconBadge icon={connectorIcon(s)} color={s.unavailableReason ? 'c12' : 'c1'} />
                }
                trailing={<Badge label={s.badge.label} tone={s.badge.tone} />}
                dimmed={s.unavailableReason !== null}
              />
              {s.unavailableReason ? (
                <Text variant="caption" tone="faint" style={styles.reason}>
                  {s.unavailableReason}
                </Text>
              ) : null}
            </View>
          ))}
        </Section>
      ))}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  // Lines up under the connector name: row padding + icon + gap.
  reason: {
    paddingLeft: theme.space.lg + theme.size.avatarMd + theme.space.md,
    paddingRight: theme.space.lg,
    paddingBottom: theme.space.md,
  },
}));
