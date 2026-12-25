import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native-unistyles';
import { HStack, VStack } from './Layout';
import { Text } from './Text';

/** What to do, and what helps with it: something to copy, a button. */
export interface Step {
  text: string;
  below?: ReactNode;
}

/** Numbered steps for something that is done outside the app, one after the other. */
export function Steps({ steps, testID }: { steps: readonly (string | Step)[]; testID?: string }) {
  return (
    <VStack gap="sm" testID={testID}>
      {steps.map((step, i) => {
        const { text, below } = typeof step === 'string' ? { text: step, below: undefined } : step;
        return (
          <HStack key={text} gap="md" align="flex-start">
            <Text variant="label" tone="muted" numeric style={styles.number}>
              {String(i + 1)}
            </Text>
            <VStack gap="sm" flex={1}>
              <Text variant="body">{text}</Text>
              {below}
            </VStack>
          </HStack>
        );
      })}
    </VStack>
  );
}

const styles = StyleSheet.create((theme) => ({
  // Every number takes the same room, on the first line of its step.
  number: { minWidth: theme.space.md, lineHeight: theme.type.body.lineHeight },
}));
