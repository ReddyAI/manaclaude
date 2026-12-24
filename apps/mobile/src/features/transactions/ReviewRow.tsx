import { View } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import type { Lookups } from '../../data/selectors';
import { ConfidencePill } from './ConfidencePill';
import type { ReviewItem } from './reviewQueue';
import { TransactionRow } from './TransactionRow';

/**
 * A transaction waiting for review, on Home and in the queue: tap the row to
 * change something, tap the check to say it is right.
 */
export function ReviewRow({
  item,
  lookups,
  onOpen,
  onCheck,
  testID,
}: {
  item: ReviewItem;
  lookups: Lookups;
  onOpen: (txn: Transaction) => void;
  onCheck: () => void;
  /** Of the check button. */
  testID: string;
}) {
  return (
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
}

const styles = StyleSheet.create((theme) => ({
  row: { flexDirection: 'row', alignItems: 'center' },
  txn: { flex: 1 },
  check: { paddingRight: theme.space.md },
}));
