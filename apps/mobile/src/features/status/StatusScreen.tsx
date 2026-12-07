import { formatShortDate, type WorkerStatusResponse } from '@manaclaude/shared';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform } from 'react-native';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState, SectionHeader } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { api, errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useFinance } from '../../data/store';
import { BackAction } from '../planning/BackAction';
import { connectionsLine, nightlyLine, ratesLine, type StatusLine } from './statusText';
import { BUILD_COMMIT, checkUpdates, shortSha, type UpdateCheck } from './updates';

/** GET /v1/status */
export function loadWorkerStatus(): Promise<WorkerStatusResponse> {
  return api<WorkerStatusResponse>('GET', '/v1/status');
}

function Line({ line, testID }: { line: StatusLine; testID: string }) {
  return (
    <Text variant="body" tone={line.tone === 'pending' ? 'pending' : undefined} testID={testID}>
      {line.text}
    </Text>
  );
}

const open = (url: string) => void Linking.openURL(url).catch(() => {});

/**
 * Status (Settings, Status and updates): which commit the Worker and this app
 * come from, whether a newer APK or unreleased Worker changes are waiting,
 * and how the scheduled work is going: night jobs, exchange rates, syncs.
 * Opening it, or Check again, asks the Worker once and GitHub up to three times.
 */
export function StatusScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const data = useFinance();
  const [round, setRound] = useState(0);
  const request = `${config.scope}:${round}`;
  const [result, setResult] = useState<{
    request: string;
    status?: WorkerStatusResponse;
    error?: string;
  } | null>(null);
  const [updates, setUpdates] = useState<{ request: string; check: UpdateCheck } | null>(null);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    loadWorkerStatus().then(
      (status) => {
        if (!live) return;
        setResult({ request, status });
        void checkUpdates({
          appCommit: BUILD_COMMIT,
          workerCommit: status.release,
          web: Platform.OS === 'web',
        }).then((check) => live && setUpdates({ request, check }));
      },
      (e: unknown) => {
        if (live && !isSuperseded(e)) setResult({ request, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [ready, request]);

  const current = result?.request === request ? result : null;
  const status = current?.status;
  const check = updates?.request === request ? updates.check : null;
  const version = Constants.expoConfig?.version ?? '';

  return (
    <Screen
      title="Status and updates"
      actions={<BackAction fallback="/settings" />}
      testID="screen-status"
    >
      {!ready ? (
        <Card>
          <EmptyState
            icon="cloud-off"
            title="Set up the backend first"
            message="Enter the Worker address and your API token in Settings, Backend."
          />
        </Card>
      ) : null}

      {ready && !current ? <ActivityIndicator accessibilityLabel="Loading" /> : null}
      {current?.error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="status-error">
            {`Could not reach your Worker. ${current.error}`}
          </Text>
        </Banner>
      ) : null}

      {status ? (
        <>
          <SectionHeader title="Versions" />
          <Card>
            <VStack gap="xs">
              <Text variant="body" selectable testID="status-worker-release">
                {status.release
                  ? `Your Worker runs ${shortSha(status.release)}.`
                  : 'Your Worker did not say which commit it runs.'}
              </Text>
              <Text variant="body" selectable testID="status-app-build">
                {BUILD_COMMIT
                  ? `This app is ${version} from ${shortSha(BUILD_COMMIT)}.`
                  : `This app is ${version}, built on a computer (no commit recorded).`}
              </Text>
            </VStack>
          </Card>

          <SectionHeader title="Updates" />
          <Card>
            {!check ? (
              <ActivityIndicator accessibilityLabel="Checking GitHub" />
            ) : (
              <VStack gap="md">
                {check.app.kind === 'newer' ? (
                  <VStack gap="xs" testID="status-app-newer">
                    <Text variant="bodyStrong">A newer app is ready</Text>
                    <Text variant="body">
                      {`Built from ${shortSha(check.app.sha)} on ${formatShortDate(check.app.date, status.now.slice(0, 10))}. Open the build while signed in to GitHub, download billionaire-${shortSha(check.app.sha)}.apk under Artifacts, unzip it and install it over this app. Your data stays.`}
                    </Text>
                    <HStack>
                      <Button
                        label="Open the build"
                        size="sm"
                        variant="secondary"
                        onPress={() => check.app.kind === 'newer' && open(check.app.url)}
                        testID="status-open-build"
                      />
                    </HStack>
                  </VStack>
                ) : check.app.kind === 'reload' ? (
                  <Text variant="body" tone="pending" testID="status-app-reload">
                    This page is older than your Worker. Reload it to get the newest app.
                  </Text>
                ) : check.app.kind === 'unknown' ? (
                  <Text variant="body" tone="muted" testID="status-app-unknown">
                    {check.app.reason}
                  </Text>
                ) : (
                  <Text variant="body" testID="status-app-current">
                    This app is the newest build.
                  </Text>
                )}

                {check.worker.kind === 'behind' ? (
                  <VStack gap="xs" testID="status-worker-behind">
                    <Text variant="bodyStrong">
                      {`main has ${check.worker.commits} ${check.worker.commits === 1 ? 'commit' : 'commits'} your Worker does not run yet`}
                    </Text>
                    <Text variant="body">
                      To release them: on GitHub open Actions, then Deploy, then Run workflow, and
                      approve it (docs/setup.md, step 6). Back up first if the release has a
                      database change.
                    </Text>
                    <HStack>
                      <Button
                        label="See the changes"
                        size="sm"
                        variant="secondary"
                        onPress={() => check.worker.kind === 'behind' && open(check.worker.url)}
                        testID="status-open-changes"
                      />
                    </HStack>
                  </VStack>
                ) : check.worker.kind === 'unknown' ? (
                  <Text variant="body" tone="muted" testID="status-worker-unknown">
                    {check.worker.reason}
                  </Text>
                ) : (
                  <Text variant="body" testID="status-worker-current">
                    Your Worker runs the newest main.
                  </Text>
                )}
              </VStack>
            )}
          </Card>

          <SectionHeader title="Scheduled work" />
          <Card>
            <VStack gap="sm">
              <Line line={nightlyLine(status)} testID="status-nightly" />
              <Line line={ratesLine(status)} testID="status-rates" />
              <Line
                line={connectionsLine(data.connections, Date.parse(status.now))}
                testID="status-connections"
              />
            </VStack>
          </Card>
        </>
      ) : null}

      {ready && current ? (
        <HStack>
          <Button
            label="Check again"
            variant="secondary"
            onPress={() => setRound((r) => r + 1)}
            testID="status-refresh"
          />
        </HStack>
      ) : null}
    </Screen>
  );
}
