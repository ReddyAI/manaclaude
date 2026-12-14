import type { PropertyValueProvider } from '@manaclaude/shared';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Chip, TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { BackendError, errorText } from '../../data/backend/client';
import { useFinance } from '../../data/store';
import { linkApi } from './linkApi';
import type { FlowProps } from './types';

const PROVIDER_TEXT: Record<PropertyValueProvider, string> = {
  rentcast:
    'RentCast estimates what a US home is worth from its address. Its free plan has 50 calls a month, so the value refreshes at most once a month.',
  realie:
    'Realie reads US county parcel records for the address and uses its model value, or the assessed market value when there is none. The value refreshes at most once a month.',
};

/** A ZIP is 5 digits, or ZIP+4. */
const ZIP = /^\d{5}(-\d{4})?$/;
const STATE = /^[A-Za-z]{2}$/;

/**
 * Property value (RentCast, Realie): a US address, valued on each monthly
 * sync. A property you already keep by hand can take the value instead of a
 * second account appearing. Nothing is sent to the provider until the first
 * sync after this.
 */
export function PropertyFlow({ connector, connectionId, onLinked }: FlowProps) {
  const provider: PropertyValueProvider = connector === 'realie' ? 'realie' : 'rentcast';
  const data = useFinance();
  // Only a USD property kept by hand can take the value.
  const manual = data.accounts.filter(
    (a) => a.type === 'property' && a.connectionId === null && a.currency === 'USD' && !a.hidden,
  );
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zip, setZip] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);

  const cityNeeded = provider === 'rentcast';
  const zipOk = zip.trim() === '' || ZIP.test(zip.trim());
  const ready =
    street.trim().length >= 3 &&
    STATE.test(state.trim()) &&
    zipOk &&
    (!cityNeeded || city.trim().length > 0);

  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await linkApi.property({
        provider,
        street: street.trim(),
        state: state.trim().toUpperCase(),
        ...(city.trim() ? { city: city.trim() } : {}),
        ...(zip.trim() ? { zip: zip.trim() } : {}),
        ...(accountId && !connectionId ? { accountId } : {}),
        connectionId,
      });
      onLinked(done.connectionIds, done.repaired);
    } catch (e) {
      setError(
        e instanceof BackendError && e.code === 'not_configured'
          ? `${errorText(e)} Until then, keep this property's value by hand on the Accounts screen.`
          : errorText(e),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Card>
      <VStack gap="md">
        <Text variant="body" testID="property-help">
          {PROVIDER_TEXT[provider]}
        </Text>
        <TextField
          label="Street"
          value={street}
          onChangeText={(t) => {
            setStreet(t);
            setError(null);
          }}
          placeholder="5500 Grand Lake Dr"
          autoCorrect={false}
          testID="property-street"
        />
        <TextField
          label={cityNeeded ? 'City' : 'City (optional, checks the match)'}
          value={city}
          onChangeText={setCity}
          autoCorrect={false}
          testID="property-city"
        />
        <HStack gap="sm" align="flex-start">
          <View style={styles.half}>
            <TextField
              label="State"
              value={state}
              onChangeText={(t) => setState(t.toUpperCase())}
              placeholder="TX"
              maxLength={2}
              autoCapitalize="characters"
              autoCorrect={false}
              testID="property-state"
            />
          </View>
          <View style={styles.half}>
            <TextField
              label="ZIP (optional)"
              value={zip}
              onChangeText={setZip}
              placeholder="78244"
              maxLength={10}
              keyboardType="number-pad"
              error={zipOk ? undefined : 'Use a 5-digit ZIP code.'}
              testID="property-zip"
            />
          </View>
        </HStack>
        {manual.length > 0 && !connectionId ? (
          <VStack gap="xs">
            <Text variant="label" tone="muted">
              Which account gets the value
            </Text>
            <View style={styles.chips}>
              <Chip
                label="A new property account"
                selected={accountId === null}
                onPress={() => setAccountId(null)}
                testID="property-account-new"
              />
              {manual.map((a) => (
                <Chip
                  key={a.id}
                  label={a.name}
                  selected={accountId === a.id}
                  onPress={() => setAccountId(a.id)}
                  testID={`property-account-${a.id}`}
                />
              ))}
            </View>
            <Text variant="caption" tone="muted">
              {accountId
                ? 'This account keeps its name and history; its value then comes from the provider.'
                : 'The first sync adds the property as a new account.'}
            </Text>
          </VStack>
        ) : null}
        {error ? (
          <Text variant="caption" tone="danger" testID="link-error">
            {error}
          </Text>
        ) : null}
        <Button
          label="Save the address"
          loading={busy}
          disabled={!ready}
          onPress={save}
          testID="property-save"
        />
      </VStack>
    </Card>
  );
}

const styles = StyleSheet.create((theme) => ({
  half: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
}));
