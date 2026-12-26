import type { McpClientSummary } from '@manaclaude/shared';
import { formatShortDate } from '@manaclaude/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Badge } from '../../design/components/Controls';
import { Divided, HStack, VStack } from '../../design/components/Layout';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { assistantsStore, removeAssistant } from './connected';

/** "Allowed Dec 3 · read, write" or "Registered, never allowed". */
export function assistantStatus(a: McpClientSummary): string {
  if (!a.connected) return 'Registered, not allowed in';
  const when = a.connectedAt ? `Allowed ${formatShortDate(a.connectedAt.slice(0, 10))}` : 'Allowed';
  return a.scopes.length ? `${when} · ${a.scopes.join(', ')}` : when;
}

/**
 * Assistants registered with the Worker's MCP server (Claude, Perplexity, or
 * one added by hand above), whether each is allowed in now, and Remove (a
 * second tap confirms), which deletes it and revokes its access.
 */
export function ConnectedAssistants() {
  const { scope } = useBackendConfig();
  const { value: list, error } = assistantsStore.use();
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    void assistantsStore.load();
  }, [scope]);

  const remove = async (id: string) => {
    if (busy) return;
    if (confirm !== id) {
      setConfirm(id);
      setProblem(null);
      return;
    }
    setBusy(id);
    try {
      await removeAssistant(id);
      setConfirm(null);
      await assistantsStore.load();
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      title="Connected assistants"
      foot="Removing one here also means connecting it again in that assistant to use it."
      testID="assistants-connected"
    >
      {error ? (
        <Text variant="body" tone="danger" style={styles.note} testID="assistants-error">
          {error}
        </Text>
      ) : list === null ? (
        <Text variant="body" tone="muted" style={styles.note}>
          Loading...
        </Text>
      ) : list.length === 0 ? (
        <Text variant="body" tone="muted" style={styles.note} testID="assistants-none">
          No assistant is registered with your backend.
        </Text>
      ) : (
        <Divided>
          {list.map((a) => (
            <View key={a.clientId} style={styles.row} testID={`assistant-${a.clientId}`}>
              <HStack gap="sm" justify="space-between" align="flex-start">
                <VStack gap="xxs" flex={1}>
                  <Text variant="bodyStrong">{a.name ?? 'An assistant with no name'}</Text>
                  <Text variant="caption" tone="muted">
                    {[assistantStatus(a), a.redirectHosts.join(', ')].filter(Boolean).join(' · ')}
                  </Text>
                </VStack>
                {a.connected ? <Badge label="Allowed" tone="income" /> : null}
              </HStack>
              <HStack gap="sm" align="center">
                <Button
                  label={confirm === a.clientId ? 'Remove it for good' : 'Remove'}
                  size="sm"
                  variant={confirm === a.clientId ? 'danger' : 'secondary'}
                  loading={busy === a.clientId}
                  disabled={busy !== null && busy !== a.clientId}
                  onPress={() => void remove(a.clientId)}
                  testID={`assistant-remove-${a.clientId}`}
                />
                {confirm === a.clientId ? (
                  <Text variant="caption" tone="muted" style={styles.flex}>
                    It loses access; a token it already has works for up to an hour more.
                  </Text>
                ) : null}
              </HStack>
            </View>
          ))}
        </Divided>
      )}
      {problem ? (
        <Text variant="caption" tone="danger" style={styles.note} testID="assistants-problem">
          {`Not removed. ${problem}`}
        </Text>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    gap: theme.space.sm,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
  },
  note: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
  flex: { flex: 1 },
}));
