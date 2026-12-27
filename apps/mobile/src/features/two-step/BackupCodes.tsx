import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { copySecret } from '../lock/secrets';
import { MONO } from '../passes/mono';

export const BACKUP_CODES_TITLE = 'Keep these backup codes';

/** Ten codes, shown this once. */
export function BackupCodes({ codes }: { codes: readonly string[] }) {
  return (
    <VStack gap="lg">
      <Text variant="body">
        Each one gets you in once when your authenticator app isn&apos;t there. Without the app and
        without these, only the backend&apos;s own switch on GitHub lets you back in.
      </Text>
      <View style={styles.codes} testID="two-step-codes" accessibilityLabel={codes.join(', ')}>
        {codes.flatMap((left, i) =>
          i % 2 === 1 ? (
            []
          ) : (
            <View key={left} style={styles.pair}>
              {codes.slice(i, i + 2).map((code) => (
                <Text key={code} variant="body" style={styles.code}>
                  {code}
                </Text>
              ))}
            </View>
          ),
        )}
      </View>
      <Text variant="caption" tone="muted">
        You see them only now. Paper or a password manager is a good place, and not only on this
        device. They have nothing to do with the recovery code of your gift card PINs.
      </Text>
    </VStack>
  );
}

export function BackupCodesActions({
  codes,
  onDone,
}: {
  codes: readonly string[];
  onDone: () => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <SheetActions
      note={
        note ? (
          <Text variant="caption" tone="muted" testID="two-step-codes-note">
            {note}
          </Text>
        ) : null
      }
      aside={
        <Button
          label="Copy"
          variant="secondary"
          icon="copy"
          yours
          onPress={() =>
            void copySecret(codes.join('\n')).then((ok) =>
              setNote(
                ok
                  ? 'Copied. They leave the clipboard after a minute.'
                  : "They couldn't be copied. Write them down instead.",
              ),
            )
          }
          testID="two-step-codes-copy"
        />
      }
    >
      <Button label="I kept them" fullWidth yours onPress={onDone} testID="two-step-codes-kept" />
    </SheetActions>
  );
}

const styles = StyleSheet.create((theme) => ({
  codes: {
    gap: theme.space.sm,
    padding: theme.space.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.fill,
  },
  // Two in a row, and one under the other where the letters are set large.
  pair: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: theme.space.xl,
    rowGap: theme.space.sm,
  },
  code: { fontFamily: MONO },
}));
