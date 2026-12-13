import type { Alert } from '@manaclaude/shared';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { appendPage } from '../../data/backend/paging';
import { ShowOlder } from '../../data/backend/ShowOlder';
import { listDismissedAlerts, restoreAlert } from './alertsApi';
import { restored } from './alertsStore';

/**
 * Dismissed alerts, read only when asked for (GET /v1/alerts?dismissed=1),
 * each with "Bring back" (POST /v1/alerts/:id/restore). Bringing one back
 * twice changes nothing, so a lost answer can simply be tried again.
 */
export function DismissedAlerts() {
  const { scope } = useBackendConfig();
  const [shown, setShown] = useState<{
    scope: string;
    alerts: Alert[];
    nextCursor: string | null;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const list = shown?.scope === scope ? shown.alerts : null;

  /** The first page, or with `older` the page after the one shown. */
  const load = async (older = false) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(older ? 'older' : 'list');
    setProblem(null);
    try {
      const cursor = older && shown?.scope === scope ? shown.nextCursor : null;
      const page = await listDismissedAlerts(cursor);
      setShown((s) => ({
        scope,
        alerts: cursor && s?.scope === scope ? appendPage(s.alerts, page.items) : page.items,
        nextCursor: page.nextCursor,
      }));
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  const bringBack = async (a: Alert) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(a.id);
    setProblem(null);
    try {
      await restoreAlert(a.id);
      setShown((s) => (s ? { ...s, alerts: s.alerts.filter((x) => x.id !== a.id) } : s));
      await restored(a.id);
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  return (
    <VStack gap="sm">
      {list === null ? (
        <HStack>
          <Button
            label="Show dismissed alerts"
            size="sm"
            variant="ghost"
            loading={busy === 'list'}
            onPress={() => void load()}
            testID="alerts-show-dismissed"
          />
        </HStack>
      ) : list.length === 0 ? (
        <Text variant="caption" tone="muted" testID="alerts-dismissed-empty">
          No dismissed alerts.
        </Text>
      ) : (
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            Dismissed
          </Text>
          <Card padding="none">
            {list.map((a) => (
              <View key={a.id} style={styles.row} testID={`alert-dismissed-${a.id}`}>
                <Text variant="body">{a.message}</Text>
                <HStack>
                  <Button
                    label="Bring back"
                    size="sm"
                    variant="secondary"
                    loading={busy === a.id}
                    disabled={busy !== null && busy !== a.id}
                    onPress={() => void bringBack(a)}
                    testID={`alert-restore-${a.id}`}
                  />
                </HStack>
              </View>
            ))}
          </Card>
          <ShowOlder
            more={!!shown?.nextCursor}
            loading={busy === 'older'}
            onPress={() => void load(true)}
            testID="alerts-dismissed-older"
          />
        </VStack>
      )}
      {problem ? (
        <Text variant="caption" tone="danger" testID="alerts-dismissed-problem">
          {problem}
        </Text>
      ) : null}
    </VStack>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    gap: theme.space.xs,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderBottomWidth: theme.size.hairline,
    borderColor: theme.colors.border,
  },
}));
