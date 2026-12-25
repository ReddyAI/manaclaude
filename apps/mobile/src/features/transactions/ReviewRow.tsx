import { View } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Text } from '../../design/components/Text';
import type { Lookups } from '../../data/selectors';
import { ConfidencePill } from './ConfidencePill';
import type { ReviewItem } from './reviewQueue';
import { TransactionRow } from './TransactionRow';

/** What the button under a question says. */
export const ASK_LABEL = { share: 'Share again', payback: 'Yes' } as const;

/**
 * A transaction waiting for review, on Home and in the queue: tap the row to
 * change something, tap the check to say it is right. A question about shared
 * costs is under it, with one button.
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
  /** Yes to the question under it. */
  onAnswer: () => void;
  /** Of the check button. */
  testID: string;
}) {
  const { ask } = item;
  const row = (
    <View style={styles.row}>
      <View style={styles.txn}>
        <TransactionRow
          row={item}
          lookups={lookups}
          onOpen={onOpen}
          caption={<ConfidencePill item={item} />}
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
  if (!ask) return row;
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
          onPress={onAnswer}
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
}));
