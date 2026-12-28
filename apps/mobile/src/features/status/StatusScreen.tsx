import { formatShortDate, type WorkerStatusResponse } from '@manaclaude/shared';
import Constants from 'expo-constants';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform } from 'react-native';
import { Button } from '../../design/components/Button';
import { Banner } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { api, errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { useFinance } from '../../data/store';
import { openOutside } from '../../navigation/outside';
import { missingRatesText, rateRanges } from '../currency/rateRanges';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { ProblemsSection } from '../problems/ProblemsSection';
import { ScrollingSection } from './ScrollingSection';
import { backupLine, connectionsLine, nightlyLine, ratesLine, type StatusLine } from './statusText';
import {
  BUILD_COMMIT,
  checkUpdates,
  runPage,
  shortSha,
  type Unknown,
  type UpdateCheck,
} from './updates';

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

/** Why the app can't tell, and the page that says it once you are signed in to GitHub. */
function NotKnown({ answer, link, testID }: { answer: Unknown; link: string; testID: string }) {
  const { reason, url } = answer;
  return (
    <VStack gap="xs">
      <Text variant="body" tone="muted" testID={testID}>
        {reason}
      </Text>
      {url ? (
        <HStack>
          <Button
            label={link}
            size="sm"
            variant="secondary"
            onPress={() => void openOutside(url)}
            yours
            testID={`${testID}-open`}
          />
        </HStack>
      ) : null}
    </VStack>
  );
}

/**
 * Status (Settings, Status and updates): which commit the Worker and this app
 * come from, whether a newer APK or unreleased Worker changes are waiting,
 * and how the scheduled work is going: night jobs, exchange rates, syncs.
 * Opening it, or Check again, asks the Worker once and GitHub up to four times.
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

  const { mode, primaryCurrency, secondaryCurrency, reportCurrency } = useMoneyDisplay();
  const loaded = useBackendStatus().mode === 'live';
  const missing = useMemo(() => {
    if (!loaded) return null;
    const reports = mode === 'BOTH' ? [primaryCurrency, secondaryCurrency] : [reportCurrency];
    return missingRatesText(rateRanges(data, reports));
  }, [loaded, mode, primaryCurrency, secondaryCurrency, reportCurrency, data]);

  const current = result?.request === request ? result : null;
  const status = current?.status;
  const check = updates?.request === request ? updates.check : null;
  const version = Constants.expoConfig?.version ?? '';

  return (
    <Screen title="Status and updates" back="/settings" width="narrow" testID="screen-status">
      {!ready ? (
        <NeedsBackend why="Versions, updates and scheduled work come from your backend." />
      ) : null}

      {ready && !current ? <ActivityIndicator accessibilityLabel="Loading" /> : null}
      {current?.error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="status-error">
            {`Could not reach your backend. ${current.error}`}
          </Text>
        </Banner>
      ) : null}

      {status ? (
        <>
          <Section title="Versions" padded>
            <VStack gap="xs">
              <Text variant="body" selectable testID="status-worker-release">
                {status.release
                  ? `Your backend runs ${shortSha(status.release)}.`
                  : 'Your backend did not say which commit it runs.'}
              </Text>
              <Text variant="body" selectable testID="status-app-build">
                {BUILD_COMMIT
                  ? `This app is ${version} from ${shortSha(BUILD_COMMIT)}.`
                  : `This app is ${version}, built on a computer (no commit recorded).`}
              </Text>
            </VStack>
          </Section>

          <Section title="Updates" padded>
            {!check ? (
              <ActivityIndicator accessibilityLabel="Checking GitHub" />
            ) : (
              <VStack gap="md">
                {check.app.kind === 'newer' ? (
                  <VStack gap="xs" testID="status-app-newer">
                    <Text variant="bodyStrong">A newer app is ready</Text>
                    <Text variant="body">
                      {`Built from ${shortSha(check.app.sha)} on ${formatShortDate(check.app.date, status.now.slice(0, 10))}. Open the build while signed in to GitHub, download passbook-${shortSha(check.app.sha)}.apk under Artifacts, unzip it and install it over this app. Your data stays.`}
                    </Text>
                    <HStack>
                      <Button
                        label="Open the build"
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          if (check.app.kind === 'newer') void openOutside(check.app.url);
                        }}
                        yours
                        testID="status-open-build"
                      />
                    </HStack>
                  </VStack>
                ) : check.app.kind === 'reload' ? (
                  <Text variant="body" tone="pending" testID="status-app-reload">
                    This page is older than your backend. Reload it to get the newest app.
                  </Text>
                ) : check.app.kind === 'unknown' ? (
                  <NotKnown answer={check.app} link="Open the builds" testID="status-app-unknown" />
                ) : (
                  <Text variant="body" testID="status-app-current">
                    This app is the newest build.
                  </Text>
                )}

                {check.worker.kind === 'behind' ? (
                  <VStack gap="xs" testID="status-worker-behind">
                    <Text variant="bodyStrong">
                      {`main has ${check.worker.commits} ${check.worker.commits === 1 ? 'commit' : 'commits'} your backend does not run yet`}
                    </Text>
                    <Text variant="body">
                      To release them: on GitHub open Actions, then Deploy to Cloudflare, then Run
                      workflow, and approve it when it asks (docs/setup.md, step 6). It makes a
                      backup first.
                    </Text>
                    <HStack>
                      <Button
                        label="See the changes"
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          if (check.worker.kind === 'behind') void openOutside(check.worker.url);
                        }}
                        yours
                        testID="status-open-changes"
                      />
                    </HStack>
                  </VStack>
                ) : check.worker.kind === 'unknown' ? (
                  <NotKnown
                    answer={check.worker}
                    link="See the changes"
                    testID="status-worker-unknown"
                  />
                ) : (
                  <Text variant="body" testID="status-worker-current">
                    Your backend runs the newest main.
                  </Text>
                )}
              </VStack>
            )}
          </Section>

          <Section title="Backups" padded>
            <VStack gap="sm">
              <Line line={backupLine(status)} testID="status-backup" />
              {status.backup?.run ? (
                <HStack>
                  <Button
                    label="See it on GitHub"
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      if (status.backup?.run) void openOutside(runPage(status.backup.run));
                    }}
                    yours
                    testID="status-open-backup"
                  />
                </HStack>
              ) : null}
            </VStack>
          </Section>

          <Section title="Scheduled work" padded>
            <VStack gap="sm">
              <Line line={nightlyLine(status)} testID="status-nightly" />
              <Line line={ratesLine(status)} testID="status-rates" />
              {missing ? (
                <Line line={{ text: missing, tone: 'pending' }} testID="status-rates-missing" />
              ) : null}
              <Line
                line={connectionsLine(data.connections, Date.parse(status.now))}
                testID="status-connections"
              />
            </VStack>
          </Section>
        </>
      ) : null}

      <ProblemsSection ready={ready} request={request} />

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

      <ScrollingSection />
    </Screen>
  );
}
