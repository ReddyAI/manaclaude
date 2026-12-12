import type { KeyConnectorId } from '@manaclaude/shared';
import { useState } from 'react';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { SegmentedControl, TextField } from '../../design/components/Controls';
import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText } from '../../data/backend/client';
import { linkApi } from './linkApi';
import type { FlowProps } from './types';

interface KeyHelp {
  steps: string;
  key: string;
  /** The key is the whole login (a token): hide it as it is typed. */
  keyIsSecret?: boolean;
  /** Null when there is no second field (Wise and the other single tokens). */
  secret: {
    label: string;
    hidden: boolean;
    multiline?: boolean;
    ok: (s: string) => boolean;
  } | null;
  /** Why the Worker saves this key without asking the provider first; the first sync checks it. */
  checkedBySync?: string;
}

/** A token that is the whole login: one hidden field. */
const token = (steps: string, key: string, checkedBySync?: string): KeyHelp => ({
  steps,
  key,
  keyIsSecret: true,
  secret: null,
  ...(checkedBySync ? { checkedBySync } : {}),
});

const longEnough = (s: string) => s.length >= 8;

export const KEY_HELP: Record<KeyConnectorId, KeyHelp> = {
  coinbase: {
    steps:
      'Make a read-only key: on coinbase.com open Settings, then API (Coinbase Developer Platform), create an API key and tick only View. Do not allow trading or transfers. Copy the key name and the private key.',
    key: 'API key name',
    secret: { label: 'Private key', hidden: false, multiline: true, ok: longEnough },
  },
  wazirx: {
    steps:
      'Make a read-only key: in WazirX open Settings, then API Key Management, create a key and leave trading and withdrawals off. Copy the API key and the secret key.',
    key: 'API key',
    secret: { label: 'Secret key', hidden: true, ok: longEnough },
  },
  kraken: {
    steps:
      'Make a read-only key: on kraken.com open Settings, then API, create a key and tick only Query Funds, Query Closed Orders & Trades and Query Ledger Entries. Leave deposits, withdrawals and trading off. Copy the API key and the private key.',
    key: 'API key',
    secret: { label: 'Private key', hidden: true, ok: longEnough },
  },
  binance: {
    steps:
      'Make a read-only key: open API Management in your Binance account, create a key and leave only Enable Reading on. Do not allow trading or withdrawals. Copy the API key and the secret key.',
    key: 'API key',
    secret: { label: 'Secret key', hidden: true, ok: longEnough },
  },
  coinstats: {
    steps:
      'Make an API key in the CoinStats API dashboard (openapi.coinstats.app) and copy it. Then copy the ID of the CoinStats portfolio to read. Both are checked with CoinStats before they are saved.',
    key: 'API key',
    secret: { label: 'Portfolio ID', hidden: false, ok: (s) => /^[A-Za-z0-9_-]{4,100}$/.test(s) },
  },
  wise: token(
    'Make a read-only token: on wise.com open Settings, then API tokens, add a token and choose Read only. Copy the token. If you do not see API tokens, your Wise account does not offer them.',
    'API token',
  ),
  ibkr_flex: {
    steps:
      'In IBKR Client Portal open Performance & Reports, then Flex Queries. Make an Activity Flex Query in XML with Account Information, Open Positions (with lot details), Trades, Cash Transactions, Cash Report and Change in Position Value, and note its query ID. Then turn on the Flex Web Service there and copy its token.',
    key: 'Flex token',
    keyIsSecret: true,
    secret: { label: 'Query ID', hidden: false, ok: (s) => /^\d{3,12}$/.test(s) },
  },
  lunch_flow: token(
    'Lunch Flow is a paid service that reaches banks through MX, Finicity, Stripe and GoCardless. Sign up at lunchflow.app, connect your banks there, then copy your API key from its dashboard.',
    'API key',
  ),
  trading212: {
    steps:
      'In the Trading 212 app open Settings, then API, and generate a key that can only read your account, portfolio and history. Leave order placing off. Copy the API key and its secret.',
    key: 'API key',
    secret: { label: 'API secret', hidden: true, ok: longEnough },
  },
  questrade: token(
    'Log in to questrade.com, open the API centre, register a personal app and generate a new manual token. Copy the token and paste it here before using it anywhere else.',
    'Refresh token',
    'Questrade replaces the token every time it is used, so it is not checked before it is saved. The first sync checks it.',
  ),
  indexa: token(
    'In the Indexa Capital web app open your user settings and create an API token. Copy it.',
    'API token',
  ),
  coinspot: {
    steps:
      'Make a read-only key: on coinspot.com.au open your account settings, then API keys, and create a Read Only key. Copy the key and its secret.',
    key: 'API key',
    secret: { label: 'Secret', hidden: true, ok: longEnough },
  },
  akahu: {
    steps:
      'Sign in at my.akahu.nz, open Developers and create a personal app for your own accounts, then connect your banks to it. Copy its user access token and its app ID token.',
    key: 'User access token',
    keyIsSecret: true,
    secret: { label: 'App ID token', hidden: true, ok: (s) => /^\S{8,500}$/.test(s) },
  },
  up: token(
    'Open api.up.com.au and follow the steps there to get your personal access token with the Up app. Copy the token.',
    'Personal access token',
  ),
  redbark: token(
    'Connect your banks in Redbark, then create an API key in your Redbark account settings and copy it.',
    'API key',
  ),
  monobank: token(
    'Open api.monobank.ua, scan the QR code with the Monobank app and copy the personal token it shows.',
    'Personal token',
    'Monobank answers once a minute, so the token is not checked before it is saved. The first sync checks it.',
  ),
  fio: token(
    'In Fio internet banking open Settings, then API, and add a token with the read-only permission (watch the account only). Copy the token.',
    'API token',
    'Fio answers once every 30 seconds, so the token is not checked before it is saved. The first sync checks it.',
  ),
};

const isKeyConnector = (id: string): id is KeyConnectorId => id in KEY_HELP;

/**
 * A read-only key or token pasted into the app: exchanges (Coinbase, WazirX,
 * Kraken, Binance, CoinSpot), CoinStats, Wise, Interactive Brokers Flex, Lunch
 * Flow, and brokerages and banks in other countries. The Worker checks it with
 * the provider before anything is saved, except where `checkedBySync` says why
 * not.
 */
export function KeysFlow({ connector, connectionId, onLinked }: FlowProps) {
  const which: KeyConnectorId = isKeyConnector(connector) ? connector : 'coinbase';
  const help = KEY_HELP[which];
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [site, setSite] = useState<'us' | 'global'>('us');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = longEnough(apiKey.trim()) && (!help.secret || help.secret.ok(apiSecret.trim()));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const done = await linkApi.keys({
        connectorId: which,
        apiKey: apiKey.trim(),
        ...(help.secret ? { apiSecret: apiSecret.trim() } : {}),
        ...(which === 'binance' ? { site } : {}),
        connectionId,
      });
      setApiKey('');
      setApiSecret('');
      onLinked(done.connectionIds, done.repaired);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <VStack gap="md">
        <Text variant="body" testID="keys-help">
          {help.steps}
        </Text>
        {which === 'binance' ? (
          <VStack gap="xs">
            <SegmentedControl
              accessibilityLabel="Which Binance"
              value={site}
              onChange={setSite}
              options={[
                { value: 'us', label: 'Binance.US' },
                { value: 'global', label: 'Binance.com' },
              ]}
            />
            <Text variant="caption" tone="muted">
              Binance.com is closed to US residents, so a key from the US is a Binance.US key.
            </Text>
          </VStack>
        ) : null}
        <TextField
          label={help.key}
          value={apiKey}
          onChangeText={setApiKey}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={help.keyIsSecret === true}
          testID="keys-key"
        />
        {help.secret ? (
          <TextField
            label={help.secret.label}
            value={apiSecret}
            onChangeText={setApiSecret}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={help.secret.hidden}
            multiline={help.secret.multiline === true}
            testID="keys-secret"
          />
        ) : null}
        {help.checkedBySync ? (
          <Text variant="caption" tone="muted" testID="keys-checked-by-sync">
            {help.checkedBySync}
          </Text>
        ) : null}
        {error ? (
          <Text variant="caption" tone="danger" testID="link-error">
            {error}
          </Text>
        ) : null}
        <Button
          label={help.checkedBySync ? 'Save' : 'Check and save'}
          loading={busy}
          disabled={!ready}
          onPress={save}
          testID="keys-save"
        />
      </VStack>
    </Card>
  );
}
