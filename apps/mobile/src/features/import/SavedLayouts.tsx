import { formatShortDate, todayLocal, type Account, type ImportMapping } from '@manaclaude/shared';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState } from '../../design/components/Decor';
import { Divided, HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { deleteImportMapping, listImportMappings } from './importApi';
import { dateFormatLabel } from './labels';

/** Where a layout's rows went last time, in words. */
export function layoutAccountText(
  accountId: string | null,
  accounts: readonly Pick<Account, 'id' | 'name'>[],
): string {
  if (accountId === null) return 'No account saved with it';
  const account = accounts.find((a) => a.id === accountId);
  return account ? `Into "${account.name}"` : 'Into an account not on this device';
}

/** The columns a layout reads, in one line. */
export function layoutColumnsText(layout: ImportMapping): string {
  const m = layout.mapping;
  return [
    `Dates ${dateFormatLabel(m.dateFormat).toLowerCase()}`,
    m.amountMode === 'debit_credit' ? 'money out and in in two columns' : 'one amount column',
    // Since Codex's #31 the Worker reads each new file from the lines above
    // its own header; the stored count only describes the last file saved.
    m.skipRows > 0
      ? `last file had ${m.skipRows} ${m.skipRows === 1 ? 'line' : 'lines'} above the header`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The CSV layouts the Worker saved (GET /v1/import-mappings), most recently
 * used first. The next file with the same columns imports with its layout.
 * Delete (a second tap confirms) removes one; the next such file then asks
 * for its columns again. Deleting twice changes nothing, so a failed or lost
 * answer can be tried again.
 */
export function SavedLayouts() {
  const data = useFinance();
  const today = useToday();
  const { scope } = useBackendConfig();
  const [round, setRound] = useState(0);
  // A changed backend (scope) or Try again (round) makes a new request. Until
  // it answers, the list shows Loading; an older request's late answer, or
  // its error, is dropped.
  const request = `${scope}:${round}`;
  const [result, setResult] = useState<{
    request: string;
    layouts?: ImportMapping[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    let live = true;
    // A list from an older backend never arrives: api() drops it as superseded.
    listImportMappings().then(
      (list) => setResult({ request, layouts: list }),
      (e: unknown) => {
        if (live) setResult({ request, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [request]);

  const current = result?.request === request ? result : null;
  const layouts = current?.layouts ?? null;
  const error = current?.error ?? null;

  const retry = useCallback(() => setRound((r) => r + 1), []);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ signature: string; text: string } | null>(null);

  const remove = async (signature: string) => {
    if (deleting) return;
    if (confirm !== signature) {
      setConfirm(signature);
      setRowError(null);
      return;
    }
    setDeleting(signature);
    try {
      await deleteImportMapping(signature);
      setConfirm(null);
      retry();
    } catch (e) {
      if (!isSuperseded(e)) setRowError({ signature, text: errorText(e) });
    } finally {
      setDeleting(null);
    }
  };

  return (
    <VStack gap="md" testID="saved-layouts">
      <Text variant="caption" tone="muted">
        When an import of a bank CSV is saved, your backend keeps its column layout. The next file
        with the same columns uses it with no questions.
      </Text>
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <VStack gap="xs">
            <Text variant="caption" testID="saved-layouts-error">
              {error}
            </Text>
            <Button
              label="Try again"
              size="sm"
              variant="secondary"
              onPress={retry}
              testID="saved-layouts-retry"
            />
          </VStack>
        </Banner>
      ) : null}
      {layouts === null && !error ? (
        <Text variant="caption" tone="muted">
          Loading...
        </Text>
      ) : null}
      {layouts && layouts.length === 0 ? (
        <Card>
          <EmptyState
            icon="file-up"
            title="No saved layouts yet"
            message="They appear here after you import a bank CSV."
          />
        </Card>
      ) : null}
      {layouts && layouts.length > 0 ? (
        <Card padding="none">
          <Divided>
            {layouts.map((l) => (
              <View key={l.signature} style={styles.row} testID={`layout-${l.signature}`}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {l.name}
                </Text>
                <Text variant="caption" tone="muted" testID={`layout-meta-${l.signature}`}>
                  {`${layoutAccountText(l.accountId, data.accounts)} · Last used ${formatShortDate(todayLocal(new Date(l.updatedAt)), today)}`}
                </Text>
                <Text variant="caption" tone="faint">
                  {layoutColumnsText(l)}
                </Text>
                <HStack gap="sm" align="center">
                  <Button
                    label={confirm === l.signature ? 'Delete it for good' : 'Delete'}
                    size="sm"
                    variant={confirm === l.signature ? 'danger' : 'ghost'}
                    loading={deleting === l.signature}
                    disabled={deleting !== null && deleting !== l.signature}
                    onPress={() => void remove(l.signature)}
                    testID={`layout-delete-${l.signature}`}
                  />
                  {confirm === l.signature && deleting === null && rowError === null ? (
                    <Text variant="caption" tone="muted" style={styles.flex}>
                      The next file with these columns asks for them again.
                    </Text>
                  ) : null}
                </HStack>
                {rowError?.signature === l.signature ? (
                  <Text
                    variant="caption"
                    tone="danger"
                    testID={`layout-delete-error-${l.signature}`}
                  >
                    {`Not deleted. ${rowError.text}`}
                  </Text>
                ) : null}
              </View>
            ))}
          </Divided>
        </Card>
      ) : null}
    </VStack>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    gap: theme.space.xxs,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
  },
  flex: { flex: 1 },
}));
