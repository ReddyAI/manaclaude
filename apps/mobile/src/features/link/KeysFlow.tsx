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
  /** Null when there is no second field (Wise). */
  secret: {
    label: string;
    hidden: boolean;
    multiline?: boolean;
    ok: (s: string) => boolean;
  } | null;
}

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
  wise: {
    steps:
      'Make a read-only token: on wise.com open Settings, then API tokens, add a token and choose Read only. Copy the token. If you do not see API tokens, your Wise account does not offer them.',
    key: 'API token',
    keyIsSecret: true,
    secret: null,
  },
  ibkr_flex: {
    steps:
      'In IBKR Client Portal open Performance & Reports, then Flex Queries. Make an Activity Flex Query in XML with Account Information, Open Positions (with lot details), Trades, Cash Transactions, Cash Report and Change in Position Value, and note its query ID. Then turn on the Flex Web Service there and copy its token.',
    key: 'Flex token',
    keyIsSecret: true,
    secret: { label: 'Query ID', hidden: false, ok: (s) => /^\d{3,12}$/.test(s) },
  },
};

const isKeyConnector = (id: string): id is KeyConnectorId => id in KEY_HELP;

/**
 * A read-only key or token pasted into the app: exchanges (Coinbase, WazirX,
 * Kraken, Binance), CoinStats, Wise and Interactive Brokers Flex. The Worker
 * checks it with the provider before anything is saved.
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
        {error ? (
          <Text variant="caption" tone="danger" testID="link-error">
            {error}
          </Text>
        ) : null}
        <Button
          label="Check and save"
          loading={busy}
          disabled={!ready}
          onPress={save}
          testID="keys-save"
        />
      </VStack>
    </Card>
  );
}
