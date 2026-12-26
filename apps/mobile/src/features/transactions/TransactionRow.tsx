import { memo, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Avatar, IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { CheckMark } from '../../design/components/PickManySheet';
import type { Lookups } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { sameRow, type TransactionListRow } from './display';

interface TransactionRowProps {
  row: TransactionListRow;
  /** Only the categories are read, for the icon. */
  lookups: Pick<Lookups, 'categoriesById'>;
  onPress?: () => void;
  onOpen?: (txn: Transaction) => void;
  /** A long press, which starts selecting. */
  onHold?: (txn: Transaction) => void;
  /** While selecting: whether this one is. Its icon makes room for the check. */
  picked?: boolean;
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
    a.onHold === b.onHold &&
    a.picked === b.picked &&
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
  onHold,
  picked,
  caption,
  signedTransfers = false,
}: TransactionRowProps) {
  const { txn, transfer, part, person } = row;
  const unsigned = transfer && !signedTransfers;
  const plain = unsigned || row.neutral;
  const amount = part ? part.amount : txn.amount;
  const categoryId = part ? part.categoryId : txn.categoryId;
  const category = categoryId ? lookups.categoriesById.get(categoryId) : undefined;
  const leading =
    picked !== undefined ? (
      <View style={styles.check}>
        <CheckMark on={picked} />
      </View>
    ) : transfer ? (
      <IconBadge icon="link" color="c9" />
    ) : (
      <View>
        {person ? (
          <Avatar label={person.name} color={person.color} />
        ) : (
          <IconBadge
            icon={row.neutral ? (row.icon ?? 'users') : (category?.icon ?? 'circle')}
            color={(row.neutral ? undefined : category?.color) ?? 'c12'}
          />
        )}
        {!txn.reviewed ? (
          <View style={styles.unreviewed} accessibilityLabel="Not reviewed" />
        ) : null}
      </View>
    );
  return (
    <ListRow
      title={row.title}
      subtitle={row.subtitle}
      leading={leading}
      onPress={onPress ?? (onOpen ? () => onOpen(txn) : undefined)}
      onLongPress={onHold ? () => onHold(txn) : undefined}
      selected={picked}
      testID={`txn-${txn.id}`}
      accessibilityLabel={`${row.title}, ${row.subtitle}`}
      trailing={
        <View style={styles.trailing}>
          <Amount
            amount={unsigned ? Math.abs(amount) : amount}
            currency={txn.currency}
            date={txn.date}
            colorize={plain ? 'none' : 'flow'}
            tone={plain ? 'muted' : undefined}
            format={row.neutral ? { sign: 'always' } : undefined}
          />
          {caption}
        </View>
      }
    />
  );
}, sameProps);

const styles = StyleSheet.create((theme) => ({
  // As wide as the icon it takes the place of, so nothing moves.
  check: {
    width: theme.size.avatarMd,
    height: theme.size.avatarMd,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
