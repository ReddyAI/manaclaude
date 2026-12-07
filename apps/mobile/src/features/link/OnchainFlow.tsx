import type { OnchainLinkRequest } from '@manaclaude/shared';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Chip, TextField } from '../../design/components/Controls';
import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText } from '../../data/backend/client';
import { linkApi } from './linkApi';
import type { FlowProps } from './types';

type Chain = OnchainLinkRequest['chain'];

export const CHAINS: readonly { chain: Chain; label: string; example: string }[] = [
  { chain: 'bitcoin', label: 'Bitcoin', example: 'bc1q... or 1... or 3...' },
  { chain: 'evm', label: 'Ethereum', example: '0x followed by 40 letters and digits' },
  { chain: 'solana', label: 'Solana', example: '32 to 44 letters and digits' },
  { chain: 'polkadot', label: 'Polkadot', example: 'starts with 1, 46 to 48 characters' },
  { chain: 'cosmos', label: 'Cosmos', example: 'cosmos1...' },
];

/**
 * On-chain wallets: a public address, never a key or seed phrase. The Worker
 * reads balances and transfers from each chain's public service. One wallet
 * per address; the first sync says what the chain answered.
 */
export function OnchainFlow({ connectionId, onLinked }: FlowProps) {
  const [chain, setChain] = useState<Chain>('bitcoin');
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const picked = CHAINS.find((c) => c.chain === chain)!;

  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await linkApi.onchain({
        chain,
        address: address.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        connectionId,
      });
      setAddress('');
      onLinked(done.connectionIds, done.repaired);
    } catch (e) {
      setError(errorText(e));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Card>
      <VStack gap="md">
        <Text variant="body" testID="onchain-help">
          Paste the public address of a wallet you hold: the one you would give someone to send you
          coins. Never a private key or the words of a seed phrase. Balances and transfers come from
          public blockchain data; the first balance counts as one opening purchase, since no one can
          know what it cost.
        </Text>
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            Which chain
          </Text>
          <View style={styles.chips}>
            {CHAINS.map((c) => (
              <Chip
                key={c.chain}
                label={c.label}
                selected={chain === c.chain}
                onPress={() => {
                  setChain(c.chain);
                  setError(null);
                }}
                testID={`onchain-chain-${c.chain}`}
              />
            ))}
          </View>
          {chain === 'evm' ? (
            <Text variant="caption" tone="muted">
              Ethereum mainnet, with the tokens Blockscout prices.
            </Text>
          ) : null}
        </VStack>
        <TextField
          label={`${picked.label} address`}
          value={address}
          onChangeText={(t) => {
            setAddress(t);
            setError(null);
          }}
          placeholder={picked.example}
          autoCapitalize="none"
          autoCorrect={false}
          testID="onchain-address"
        />
        <TextField
          label="Name (optional)"
          value={name}
          onChangeText={setName}
          maxLength={60}
          placeholder={`${picked.label} wallet`}
          testID="onchain-name"
        />
        {error ? (
          <Text variant="caption" tone="danger" testID="link-error">
            {error}
          </Text>
        ) : null}
        <Button
          label={connectionId ? 'Save the address' : 'Add this wallet'}
          loading={busy}
          disabled={address.trim().length < 10}
          onPress={save}
          testID="onchain-save"
        />
      </VStack>
    </Card>
  );
}

const styles = StyleSheet.create((theme) => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
}));
