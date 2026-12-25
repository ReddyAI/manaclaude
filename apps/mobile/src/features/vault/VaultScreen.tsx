import { formatShortDate } from '@manaclaude/shared';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Badge } from '../../design/components/Controls';
import { Banner, EmptyState, IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { STATE_TONE } from './labels';
import { clearOpenedFiles } from './openStoredFile';
import { useToday } from '../../data/selectors';
import { fileState, formatLabel, sizeLabel, STATE_LABEL, storedFiles } from './vaultFiles';
import { ShowOlder } from '../../data/backend/ShowOlder';
import { loadMoreVault, loadVault, useVault } from './vaultStore';

/**
 * Stored statements: every file the Worker keeps in its vault (GET
 * /v1/vault), one row per file, newest first. A row opens the file's page.
 * Nothing can be changed here.
 */
export function VaultScreen() {
  const today = useToday();
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { records, loading, error, nextCursor, loadingMore } = useVault();
  const { theme } = useUnistyles();
  const [pulling, setPulling] = useState(false);

  useEffect(() => {
    // A copy left on the phone by an earlier "open" is not needed once you are back here.
    clearOpenedFiles();
    if (ready) void loadVault();
  }, [ready, config.scope]);

  if (!ready) {
    return (
      <Screen title="Stored statements" back="/accounts" width="narrow" testID="screen-vault">
        <NeedsBackend why="Statements are kept on your backend." />
      </Screen>
    );
  }

  const files = records ? storedFiles(records) : null;
  return (
    <Screen
      title="Stored statements"
      back="/accounts"
      actions={
        <IconButton
          icon="refresh-cw"
          accessibilityLabel="Reload the list"
          onPress={() => void loadVault()}
          testID="vault-reload"
        />
      }
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={theme.colors.accent}
          colors={[theme.colors.accent]}
          onRefresh={() => {
            setPulling(true);
            void loadVault().finally(() => setPulling(false));
          }}
        />
      }
      width="narrow"
      testID="screen-vault"
    >
      <Text variant="caption" tone="muted">
        A statement you imported stays with your backend as it was uploaded, also after you undo the
        import. A file you only previewed is kept for 30 days while you decide; cancelling or
        replacing that preview removes its copy.
      </Text>
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="vault-error">
            {error}
          </Text>
        </Banner>
      ) : null}
      {files === null ? (
        loading ? (
          <Text variant="caption" tone="muted" testID="vault-loading">
            Loading...
          </Text>
        ) : null
      ) : files.length === 0 ? (
        <Card>
          <EmptyState
            icon="paperclip"
            title="No stored files yet"
            message="A file is stored when you make a preview of it under Import a statement."
          />
        </Card>
      ) : (
        <>
          <Section
            title={`${files.length} ${files.length === 1 ? 'file' : 'files'}`}
            titleTestID="vault-count"
          >
            {files.map((f) => {
              const state = fileState(f.record);
              return (
                <ListRow
                  key={f.id}
                  title={f.record.fileName}
                  subtitle={[
                    formatLabel(f.record.format),
                    sizeLabel(f.record.size),
                    formatShortDate(f.copies[0]!.createdAt.slice(0, 10), today),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  leading={<IconBadge icon="paperclip" color="c5" />}
                  trailing={<Badge label={STATE_LABEL[state]} tone={STATE_TONE[state]} />}
                  onPress={() => router.push({ pathname: '/vault/[id]', params: { id: f.id } })}
                  showChevron
                  testID={`vault-file-${f.id}`}
                />
              );
            })}
          </Section>
          <ShowOlder
            more={nextCursor !== null}
            loading={loadingMore}
            onPress={() => void loadMoreVault()}
            testID="vault-older"
          />
        </>
      )}
    </Screen>
  );
}
