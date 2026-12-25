import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import type { AskLookup } from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Icon } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { PressableRow } from '../../design/components/PressableRow';
import { Text } from '../../design/components/Text';
import { goTo } from '../../navigation/navigate';
import { filterPath } from '../transactions/filters';

/**
 * A question, its answer, and what the AI looked up for it. A look-up of
 * transactions opens them in the list, to check the answer against. While
 * there is no answer yet the card says what is going on.
 */
export function ExchangeCard({
  question,
  answer,
  looked,
  onStop,
  testID,
}: {
  question: string;
  answer?: string;
  looked: readonly AskLookup[];
  onStop?: () => void;
  testID: string;
}) {
  return (
    <Card padding="none" testID={answer === undefined ? testID : undefined}>
      <View style={styles.words}>
        <Text variant="bodyStrong">{question}</Text>
        {answer === undefined ? (
          <HStack justify="space-between">
            <Text variant="body" tone="muted">
              {looked.length === 0 ? 'Thinking...' : 'Reading what was found...'}
            </Text>
            {onStop ? (
              <Button
                label="Stop"
                size="sm"
                variant="secondary"
                onPress={onStop}
                testID="ask-stop"
              />
            ) : null}
          </HStack>
        ) : (
          <>
            <Text variant="body" selectable testID={testID}>
              {answer}
            </Text>
            <Text variant="caption" tone="faint">
              Written by the AI. Check figures that matter in the app.
            </Text>
          </>
        )}
      </View>
      {looked.length > 0 ? (
        <VStack style={styles.looked}>
          <Text variant="caption" tone="muted" style={styles.head}>
            Looked up
          </Text>
          {looked.map((l) => (
            <Looked key={l.label} {...l} />
          ))}
        </VStack>
      ) : null}
    </Card>
  );
}

function Looked({ label, filter }: AskLookup) {
  const row = (
    <HStack gap="sm" style={styles.row}>
      <Icon name="search" size="sm" tone="faint" />
      <Text variant="caption" tone={filter ? 'default' : 'muted'} style={styles.label}>
        {label}
      </Text>
      {filter ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
    </HStack>
  );
  if (!filter) return row;
  return (
    <PressableRow
      pressHaptic="tap"
      accessibilityLabel={`${label}. Open in Transactions.`}
      onPress={() => goTo(filterPath(filter, label))}
      testID="ask-looked"
    >
      {row}
    </PressableRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  words: { gap: theme.space.sm, padding: theme.space.lg },
  looked: {
    paddingVertical: theme.space.sm,
    borderTopWidth: theme.size.hairline,
    borderTopColor: theme.colors.border,
  },
  head: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.xs },
  row: {
    minHeight: theme.size.touchTarget,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.xs,
  },
  label: { flex: 1 },
}));
