import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { copyText } from './copy';

/** One value with a copy button and a line saying whether it was copied. */
export function CopyRow({
  label,
  value,
  sensitive = false,
  titled = false,
  testID,
}: {
  label: string;
  value: string;
  sensitive?: boolean;
  /** The card's title already names it. */
  titled?: boolean;
  testID: string;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <VStack gap="xxs">
      {titled ? null : (
        <Text variant="label" tone="muted">
          {label}
        </Text>
      )}
      <HStack gap="sm">
        <View style={styles.value}>
          <Text variant="body" selectable testID={testID}>
            {value}
          </Text>
        </View>
        <IconButton
          icon="copy"
          variant="secondary"
          accessibilityLabel={`Copy ${label.toLowerCase()}`}
          onPress={() => {
            void copyText(value, { sensitive }).then((ok) => {
              setCopied(ok);
              if (ok) haptic('confirm');
            });
          }}
          testID={`${testID}-copy`}
        />
      </HStack>
      {copied === true ? (
        <Text variant="caption" tone="muted">
          Copied.
        </Text>
      ) : copied === false ? (
        <Text variant="caption" tone="danger">
          {"Copying didn't work here. Press and hold the text to select it."}
        </Text>
      ) : null}
    </VStack>
  );
}

const styles = StyleSheet.create({
  value: { flex: 1, minWidth: 0 },
});
