import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { loadAlerts } from './alertsStore';
import { useShownAlerts } from './shownAlerts';

/**
 * Alerts on Home: a row that shows only when something is waiting (or the list
 * could not be loaded), so a quiet day has nothing to read. It reloads
 * whenever the app's data was loaded again (pull to refresh, opening the app).
 */
export function AlertsEntry() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { lastLoadedAt } = useBackendStatus();
  const { alerts, error } = useShownAlerts();

  useEffect(() => {
    if (ready) void loadAlerts();
  }, [ready, config.scope, lastLoadedAt]);

  const n = alerts?.length ?? 0;
  if (!ready || (n === 0 && !(alerts === null && error))) return null;
  return (
    <Card padding="none">
      <ListRow
        title={n === 0 ? 'Alerts' : `${n} ${n === 1 ? 'alert' : 'alerts'}`}
        subtitle={
          n === 0
            ? 'Could not be loaded. Open to try again.'
            : 'Charges that look doubled, unusual or raised'
        }
        leading={<IconBadge icon="bell" color="c11" />}
        onPress={() => router.navigate('/alerts')}
        accessibilityLabel="Alerts"
        showChevron
        testID="alerts-entry"
      />
    </Card>
  );
}

/** The bell in Home's header, with a dot while alerts are waiting. Only with a backend set. */
export function AlertsButton() {
  const ready = isBackendReady(useBackendConfig());
  const n = useShownAlerts().alerts?.length ?? 0;
  if (!ready) return null;
  return (
    <View>
      <IconButton
        icon="bell"
        accessibilityLabel={n > 0 ? `Alerts, ${n} waiting` : 'Alerts'}
        onPress={() => router.navigate('/alerts')}
        testID="alerts-button"
      />
      {n > 0 ? <View style={styles.dot} pointerEvents="none" /> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  dot: {
    position: 'absolute',
    top: theme.space.sm,
    right: theme.space.sm,
    width: theme.size.dot,
    height: theme.size.dot,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.danger,
  },
}));
