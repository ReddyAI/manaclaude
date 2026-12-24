import { memo, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import type { Lookups } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { sameRow, type TransactionListRow } from './display';

interface TransactionRowProps {
  row: TransactionListRow;
  /** Only the categories are read, for the icon. */
  lookups: Pick<Lookups, 'categoriesById'>;
  onPress?: () => void;
  onOpen?: (txn: Transaction) => void;
  /** Small element under the amount, such as the AI confidence. */
  caption?: ReactNode;
  /** An account's own list shows its side of a transfer with a sign; the combined list shows it once, unsigned. */
  signedTransfers?: boolean;
}

function sameProps(a: TransactionRowProps, b: TransactionRowProps): boolean {
  return (
    sameRow(a.row, b.row) &&
    a.lookups.categoriesById === b.lookups.categoriesById &&
    a.onPress === b.onPress &&
    a.onOpen === b.onOpen &&
    a.caption === b.caption &&
    a.signedTransfers === b.signedTransfers
  );
}

/**
 * One transaction in any list. Pass `onOpen` a stable function and only the
 * rows a change touches are drawn again.
 */
export const TransactionRow = memo(function TransactionRow({
  row,
  lookups,
  onPress,
  onOpen,
  caption,
  signedTransfers = false,
}: TransactionRowProps) {
  const { txn, transfer } = row;
  const unsigned = transfer && !signedTransfers;
  const category = txn.categoryId ? lookups.categoriesById.get(txn.categoryId) : undefined;
  const leading = transfer ? (
    <IconBadge icon="link" color="c9" />
  ) : (
    <View>
      <IconBadge icon={category?.icon ?? 'circle'} color={category?.color ?? 'c12'} />
      {!txn.reviewed ? <View style={styles.unreviewed} accessibilityLabel="Not reviewed" /> : null}
    </View>
  );
  return (
    <ListRow
      title={row.title}
      subtitle={row.subtitle}
      leading={leading}
      onPress={onPress ?? (onOpen ? () => onOpen(txn) : undefined)}
      testID={`txn-${txn.id}`}
      accessibilityLabel={`${row.title}, ${row.subtitle}`}
      trailing={
        <View style={styles.trailing}>
          <Amount
            amount={unsigned ? Math.abs(txn.amount) : txn.amount}
            currency={txn.currency}
            date={txn.date}
            colorize={unsigned ? 'none' : 'flow'}
            tone={unsigned ? 'muted' : undefined}
          />
          {caption}
        </View>
      }
    />
  );
}, sameProps);

const styles = StyleSheet.create((theme) => ({
  trailing: { alignItems: 'flex-end', gap: theme.space.xxs },
  unreviewed: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: theme.size.dot,
    height: theme.size.dot,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
    borderWidth: theme.size.hairline,
    borderColor: theme.colors.canvas,
  },
}));
