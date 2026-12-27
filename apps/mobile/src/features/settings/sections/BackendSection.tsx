import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../../design/components/Button';
import { TextField } from '../../../design/components/Controls';
import { HStack } from '../../../design/components/Layout';
import { Text } from '../../../design/components/Text';
import { haptic } from '../../../design/haptics';
import { api, BackendError, errorText } from '../../../data/backend/client';
import {
  forgetBackendToken,
  isValidUrl,
  normalizeUrl,
  saveBackendConfig,
  useBackendConfig,
} from '../../../data/backend/config';
import { dismissBackendError, refreshDataset, useBackendStatus } from '../../../data/backend/sync';
import { CodeField } from '../../two-step/CodeField';
import { connectWithCode, signOutHere } from '../../two-step/twoStepApi';
import { SettingSpot } from '../find/SettingSpot';
import { SettingsGroup } from '../SettingsRow';

function ago(iso: string | null): string {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/**
 * Backend (session E2): the Worker URL and the APP_API_TOKEN. The token is
 * checked against the Worker before it is saved, then kept in the phone's
 * secure storage (browser storage on the web) and never shown again. With
 * two-step sign-in on, the Worker wants a code as well and gives this device a
 * token of its own.
 */
export function BackendSection() {
  const config = useBackendConfig();
  const status = useBackendStatus();
  const [url, setUrl] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<{ tone: 'danger' | 'muted'; text: string } | null>(null);
  /** The address and token just typed in are right, and the backend asked for a code. */
  const [wantsCode, setWantsCode] = useState(false);
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const asksCode = wantsCode || status.needsCode;
  // The strip over every page leads here, where the field says the same.
  useEffect(() => {
    if (status.needsCode) dismissBackendError();
  }, [status.needsCode]);
  // Counts Save and Forget presses, so a check that finishes after a later
  // press does not save its (older) credentials.
  const attempt = useRef(0);
  const shownUrl = url ?? config.url;
  const hasToken = config.token !== '';

  const save = async () => {
    const nextUrl = normalizeUrl(shownUrl);
    const nextToken = token.trim() || config.token;
    if (!isValidUrl(nextUrl)) {
      setMessage({ tone: 'danger', text: "Enter the backend's address, starting with https://." });
      return;
    }
    if (!nextToken) {
      setMessage({ tone: 'danger', text: 'Paste your APP_API_TOKEN.' });
      return;
    }
    const same = nextUrl === config.url && nextToken === config.token;
    if (same && config.deviceToken) {
      setMessage({ tone: 'muted', text: 'This device is connected already.' });
      return;
    }
    const mine = ++attempt.current;
    setChecking(true);
    setMessage(null);
    try {
      let deviceToken = '';
      if (asksCode && code.trim() !== '')
        deviceToken = await connectWithCode(nextUrl, nextToken, code.trim());
      // A cheap call that needs the token, so a wrong one is caught before it is saved.
      else
        await api('GET', '/v1/link/options', undefined, {
          url: nextUrl,
          token: nextToken,
          timeoutMs: 15_000,
        });
      if (attempt.current !== mine) return;
      await saveBackendConfig({ url: nextUrl, token: nextToken, deviceToken });
      setToken('');
      setUrl(null);
      setCode('');
      setWantsCode(false);
      setMessage({ tone: 'muted', text: 'Connected. Loading your data.' });
      haptic('confirm');
      // Another address or token loads by itself.
      if (same) void refreshDataset();
    } catch (e) {
      if (attempt.current !== mine) return;
      if (e instanceof BackendError && e.code === 'code_needed') {
        setWantsCode(true);
        if (asksCode) setMessage({ tone: 'danger', text: 'Type the code first.' });
        return;
      }
      // Turned off meanwhile: the token alone will do.
      if (e instanceof BackendError && e.code === 'two_step_off') setWantsCode(false);
      setMessage({ tone: 'danger', text: errorText(e) });
      haptic('reject');
    } finally {
      if (attempt.current === mine) setChecking(false);
    }
  };

  const statusText =
    status.mode === 'sample'
      ? "Showing made-up sample data. Enter your backend's address and API token to use your own."
      : status.loading
        ? 'Loading your data...'
        : `Using your data, loaded ${ago(status.lastLoadedAt)}${status.fromCache ? ' (saved copy)' : ''}.`;

  return (
    <SettingSpot id="backend">
      <SettingsGroup title="Backend">
        <View style={styles.body} testID="settings-backend">
          <Text variant="caption" tone={status.error && !asksCode ? 'danger' : 'muted'}>
            {asksCode
              ? 'Two-step sign-in is on, so this device needs a code. It is asked once.'
              : (status.error ?? statusText)}
          </Text>
          <TextField
            label="Backend address"
            value={shownUrl}
            onChangeText={setUrl}
            placeholder="https://manaclaude-api.<you>.workers.dev"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            testID="backend-url"
          />
          <TextField
            label="API token (APP_API_TOKEN)"
            value={token}
            onChangeText={setToken}
            placeholder={
              hasToken
                ? 'Saved. Paste a new one to replace it'
                : 'Paste it from your password manager'
            }
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            testID="backend-token"
          />
          {asksCode ? (
            <CodeField
              value={code}
              onChangeText={setCode}
              backup={backup}
              onBackup={setBackup}
              disabled={checking}
              onSubmit={() => void save()}
            />
          ) : null}
          {message ? (
            <Text variant="caption" tone={message.tone} testID="backend-message">
              {message.text}
            </Text>
          ) : null}
          <HStack gap="sm" wrap>
            <Button
              label={asksCode ? 'Connect' : hasToken ? 'Save' : 'Save and connect'}
              size="sm"
              onPress={save}
              loading={checking}
              testID="backend-save"
            />
            {hasToken ? (
              <Button
                label="Reload data"
                size="sm"
                variant="secondary"
                icon="refresh-cw"
                onPress={() => void refreshDataset()}
                loading={status.loading}
              />
            ) : null}
            {hasToken ? (
              <Button
                label="Forget token"
                size="sm"
                variant="ghost"
                onPress={() => {
                  attempt.current += 1;
                  setChecking(false);
                  setToken('');
                  setCode('');
                  setWantsCode(false);
                  signOutHere();
                  void forgetBackendToken();
                  setMessage({ tone: 'muted', text: 'Token removed. Showing sample data.' });
                }}
              />
            ) : null}
          </HStack>
        </View>
      </SettingsGroup>
    </SettingSpot>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
  },
}));
