import type { EnableBankingBanksResponse, EnableBankingLinkStatus } from '@manaclaude/shared';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Chip, TextField } from '../../design/components/Controls';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Text } from '../../design/components/Text';
import { errorText } from '../../data/backend/client';
import { linkReturnUrl, openLinkPage } from './browser';
import { linkApi } from './linkApi';
import type { FlowProps } from './types';

/** Countries Enable Banking reaches, the most used first. */
export const EB_COUNTRIES: readonly { code: string; label: string }[] = [
  { code: 'GB', label: 'United Kingdom' },
  { code: 'DE', label: 'Germany' },
  { code: 'FR', label: 'France' },
  { code: 'ES', label: 'Spain' },
  { code: 'IT', label: 'Italy' },
  { code: 'NL', label: 'Netherlands' },
  { code: 'IE', label: 'Ireland' },
  { code: 'BE', label: 'Belgium' },
  { code: 'AT', label: 'Austria' },
  { code: 'PT', label: 'Portugal' },
  { code: 'FI', label: 'Finland' },
  { code: 'SE', label: 'Sweden' },
  { code: 'DK', label: 'Denmark' },
  { code: 'NO', label: 'Norway' },
  { code: 'PL', label: 'Poland' },
  { code: 'EE', label: 'Estonia' },
  { code: 'LV', label: 'Latvia' },
  { code: 'LT', label: 'Lithuania' },
];

/** Replaced in tests. */
export const enableBankingTiming = { pollMs: 3000, maxPolls: 300 };
/** Banks shown at once; typing narrows the list. */
const SHOWN = 40;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
type Bank = EnableBankingBanksResponse['banks'][number];

/**
 * Enable Banking (EU and UK open banking): choose the country and the bank,
 * approve read access on the bank's own page, then come back. The Worker's
 * callback saves the login; this screen reads the attempt's status to learn
 * which connection it made. On the web the bank opens in a new tab and the
 * screen watches the status (Done checks it at once).
 */
export function EnableBankingFlow({ connectionId, onLinked }: FlowProps) {
  const [country, setCountry] = useState<string | null>(null);
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [linkId, setLinkId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watching = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
      watching.current = null;
    },
    [],
  );

  const pickCountry = async (code: string) => {
    setCountry(code);
    setBanks(null);
    setQuery('');
    setError(null);
    setLoading(true);
    try {
      const res = await linkApi.enableBankingBanks(code);
      if (mounted.current) setBanks(res.banks);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      if (mounted.current) setLoading(false);
    }
  };

  /** Reads the attempt once. True when it ended (saved or failed). */
  const check = async (id: string, quiet: boolean): Promise<boolean> => {
    let s: EnableBankingLinkStatus;
    try {
      s = await linkApi.enableBankingStatus(id);
    } catch (e) {
      if (!quiet) setError(errorText(e));
      return !quiet;
    }
    if (s.status === 'done' && s.completion && s.completion.connectionIds.length > 0) {
      watching.current = null;
      onLinked(s.completion.connectionIds, s.completion.repaired);
      return true;
    }
    if (s.status === 'failed') {
      watching.current = null;
      setLinkId(null);
      setError('The bank did not give access, so nothing was saved. Choose the bank to try again.');
      return true;
    }
    if (!quiet)
      setError(
        'Your bank has not reported back yet. Finish approving access on the bank page, then check again.',
      );
    return false;
  };

  const watch = async (id: string) => {
    watching.current = id;
    for (let n = 0; n < enableBankingTiming.maxPolls; n += 1) {
      await sleep(enableBankingTiming.pollMs);
      if (watching.current !== id || !mounted.current) return;
      if (await check(id, true)) return;
    }
  };

  const open = async (bank: Bank) => {
    watching.current = null;
    setBusy(bank.name);
    setError(null);
    try {
      const start = await linkApi.enableBankingStart({
        country: bank.country,
        bank: bank.name,
        connectionId,
        returnUrl: linkReturnUrl(),
      });
      setLinkId(start.linkId);
      const back = await openLinkPage(start.url);
      if (back.result === 'error') {
        setLinkId(null);
        setError(back.message ?? 'The bank link did not finish. Try again.');
      } else if (Platform.OS === 'web' && back.result === 'closed') {
        void watch(start.linkId);
      } else if (!(await check(start.linkId, true))) {
        setError(
          back.result === 'ok'
            ? 'Your bank has not reported back yet. Tap Check again in a moment.'
            : 'The bank page was closed before it reported back, so nothing was saved yet. If you did approve access, tap Check again; otherwise choose the bank again.',
        );
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const q = query.trim().toLowerCase();
  const shown = (banks ?? []).filter((b) => !q || b.name.toLowerCase().includes(q));

  return (
    <Card>
      <VStack gap="md">
        <Text variant="body" testID="eb-help">
          {
            "Enable Banking connects banks in the UK and the EU with read-only access that you approve on your bank's own page. Your bank sign-in never passes through Billionaire. Access lasts up to 90 days at most banks; then Repair asks the bank again."
          }
        </Text>
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            Country
          </Text>
          <View style={styles.chips}>
            {EB_COUNTRIES.map((c) => (
              <Chip
                key={c.code}
                label={c.label}
                selected={country === c.code}
                onPress={() => void pickCountry(c.code)}
                testID={`eb-country-${c.code}`}
              />
            ))}
          </View>
        </VStack>
        {loading ? <ActivityIndicator accessibilityLabel="Loading banks" /> : null}
        {banks ? (
          <VStack gap="xs">
            <TextField
              label="Find your bank"
              value={query}
              onChangeText={setQuery}
              icon="search"
              autoCorrect={false}
              testID="eb-search"
            />
            {shown.length === 0 ? (
              <Text variant="caption" tone="muted" testID="eb-none">
                {banks.length === 0
                  ? 'Enable Banking lists no banks for personal accounts in this country.'
                  : 'No bank matches that name.'}
              </Text>
            ) : (
              shown
                .slice(0, SHOWN)
                .map((b) => (
                  <ListRow
                    key={b.name}
                    title={b.name}
                    subtitle={busy === b.name ? 'Opening your bank...' : undefined}
                    showChevron
                    onPress={busy ? undefined : () => void open(b)}
                    testID={`eb-bank-${b.name}`}
                  />
                ))
            )}
            {shown.length > SHOWN ? (
              <Text variant="caption" tone="faint">
                {`${shown.length - SHOWN} more: type part of the name.`}
              </Text>
            ) : null}
          </VStack>
        ) : null}
        {error ? (
          <Text variant="caption" tone="danger" testID="link-error">
            {error}
          </Text>
        ) : null}
        {linkId ? (
          <Button
            label={Platform.OS === 'web' ? 'Done' : 'Check again'}
            variant="secondary"
            disabled={busy !== null}
            onPress={() => void check(linkId, false)}
            testID="eb-check"
          />
        ) : null}
      </VStack>
    </Card>
  );
}

const styles = StyleSheet.create((theme) => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
}));
