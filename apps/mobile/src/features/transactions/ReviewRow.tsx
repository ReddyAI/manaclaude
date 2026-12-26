import { View } from 'react-native';
import type { CreditAnswer, Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { HStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import type { Lookups } from '../../data/selectors';
import { ConfidencePill } from './ConfidencePill';
import type { ReviewItem } from './reviewQueue';
import { TransactionRow } from './TransactionRow';

/** What the button under a question with one answer says. */
export const ASK_LABEL = { share: 'Share again', payback: 'Yes' } as const;

/**
 * A transaction waiting for review, on Home and in the queue: tap the row to
 * change something, tap the check to say it is right. Under it stands why it is
 * asked, with a button for each answer where there are some.
 */
export function ReviewRow({
  item,
  lookups,
  onOpen,
  onCheck,
  onAnswer,
  testID,
}: {
  item: ReviewItem;
  lookups: Lookups;
  onOpen: (txn: Transaction) => void;
  onCheck: () => void;
  /** An answer to the question under it: yes, or one of its choices. */
  onAnswer: (choice?: CreditAnswer) => void;
  /** Of the check button. */
  testID: string;
}) {
  const { ask, why } = item;
  const row = (
    <View style={styles.row}>
      <View style={styles.txn}>
        <TransactionRow
          row={item}
          lookups={lookups}
          onOpen={onOpen}
          caption={why ? undefined : <ConfidencePill item={item} />}
        />
      </View>
      <View style={styles.check}>
        <IconButton
          icon="check"
          variant="secondary"
          tone="income"
          accessibilityLabel={`Mark ${item.title} reviewed`}
          onPress={onCheck}
          testID={testID}
        />
      </View>
    </View>
  );
  if (!ask && !why) return row;
  if (!ask)
    return (
      <View>
        {row}
        <View style={styles.ask}>
          <Text variant="caption" tone="muted" testID={`${testID}-why`}>
            {why}
          </Text>
        </View>
      </View>
    );
  if (ask.kind === 'money_back')
    return (
      <View>
        {row}
        <View style={[styles.ask, styles.choices]}>
          <Text variant="caption" tone="muted">
            {ask.text}
          </Text>
          <HStack gap="xs" wrap>
            {ask.choices.map((c) => (
              <Button
                key={c.key}
                label={c.label}
                variant="secondary"
                size="sm"
                accessibilityLabel={`${ask.text} ${c.label}`}
                onPress={() => onAnswer(c.answer)}
                testID={`${testID}-answer-${c.key}`}
              />
            ))}
          </HStack>
        </View>
      </View>
    );
  return (
    <View>
      {row}
      <View style={styles.ask}>
        <Text variant="caption" tone="muted" style={styles.askText}>
          {ask.text}
        </Text>
        <Button
          label={ASK_LABEL[ask.kind]}
          variant="secondary"
          size="sm"
          accessibilityLabel={`${ask.text} ${ASK_LABEL[ask.kind]}`}
          onPress={() => onAnswer()}
          testID={`${testID}-answer`}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { flexDirection: 'row', alignItems: 'center' },
  txn: { flex: 1 },
  check: { paddingRight: theme.space.md },
  // Under the name, past the icon.
  ask: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingLeft: theme.space.lg + theme.size.avatarMd + theme.space.md,
    paddingRight: theme.space.md,
    paddingBottom: theme.space.sm,
  },
  askText: { flex: 1 },
  choices: { flexDirection: 'column', alignItems: 'flex-start' },
}));
