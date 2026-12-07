import type { McpClientsResponse, McpClientSummary } from '@manaclaude/shared';
import { formatShortDate } from '@manaclaude/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Badge } from '../../design/components/Controls';
import { SectionHeader } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { api, errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';

/** GET /v1/mcp/clients */
export async function listAssistants(): Promise<McpClientSummary[]> {
  return (await api<McpClientsResponse>('GET', '/v1/mcp/clients')).clients;
}

/** DELETE /v1/mcp/clients/:id: removes it and revokes its grants. */
export async function removeAssistant(id: string): Promise<void> {
  await api<{ deleted: boolean }>('DELETE', `/v1/mcp/clients/${encodeURIComponent(id)}`);
}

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
  const [round, setRound] = useState(0);
  const request = `${scope}:${round}`;
  const [result, setResult] = useState<{
    request: string;
    list?: McpClientSummary[];
    error?: string;
  } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listAssistants().then(
      (list) => live && setResult({ request, list }),
      (e: unknown) => {
        if (live && !isSuperseded(e)) setResult({ request, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [request]);

  const current = result?.request === request ? result : null;
  const list = current?.list ?? null;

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
      setRound((r) => r + 1);
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View testID="assistants-connected">
      <SectionHeader title="Connected assistants" />
      <VStack gap="sm">
        {current?.error ? (
          <Text variant="caption" tone="danger" testID="assistants-error">
            {current.error}
          </Text>
        ) : list === null ? (
          <Text variant="caption" tone="muted">
            Loading...
          </Text>
        ) : list.length === 0 ? (
          <Text variant="caption" tone="muted" testID="assistants-none">
            No assistant is registered with your Worker.
          </Text>
        ) : (
          <Card padding="none">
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
                    variant={confirm === a.clientId ? 'danger' : 'ghost'}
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
          </Card>
        )}
        {problem ? (
          <Text variant="caption" tone="danger" testID="assistants-problem">
            {`Not removed. ${problem}`}
          </Text>
        ) : null}
        <Text variant="caption" tone="faint">
          Removing one here also means connecting it again in that assistant to use it.
        </Text>
      </VStack>
    </View>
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
  flex: { flex: 1 },
}));
