import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { IconBadge } from '../../design/components/Decor';
import { VStack } from '../../design/components/Layout';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useFinance } from '../../data/store';
import { startRepair } from '../link/repair';

/** Logins that stopped syncing, each with the button that repairs it in place. */
export function BrokenLogins() {
  const broken = useFinance().connections.filter(
    (c) => c.status === 'needs_repair' || c.status === 'error',
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  if (broken.length === 0) return null;
  return (
    <Section title={broken.length === 1 ? 'A login needs you' : `${broken.length} logins need you`}>
      {broken.map((c) => {
        const kite = c.connectorId === 'zerodha_kite';
        return (
          <View key={c.id} style={styles.row}>
            <IconBadge icon="triangle-alert" color="c2" />
            <VStack flex={1} gap="xxs">
              <Text variant="bodyStrong" numberOfLines={1}>
                {c.institutionName}
              </Text>
              <Text variant="caption" tone="muted">
                {notes[c.id] ?? c.lastError ?? 'The connection stopped syncing.'}
              </Text>
            </VStack>
            <Button
              label={kite ? 'Log in' : 'Repair'}
              accessibilityLabel={kite ? 'Log in to Zerodha' : `Repair ${c.institutionName}`}
              size="sm"
              testID={`repair-banner-${c.id}`}
              yours
              onPress={() => {
                haptic('confirm');
                void startRepair(c).then(
                  (note) => note && setNotes((n) => ({ ...n, [c.id]: note })),
                );
              }}
            />
          </View>
        );
      })}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
}));
