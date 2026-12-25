import { View } from 'react-native';
import { formatMoney, type BudgetLine, type CurrencyCode, type Category } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { ProgressBar } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { MoneyText } from '../../design/components/MoneyText';
import { PressableRow } from '../../design/components/PressableRow';
import { Text } from '../../design/components/Text';

/** Share of a budget used: 2 (well over) once nothing is left of it, even by an earlier overspend. */
export function usedShare(line: Pick<BudgetLine, 'spent' | 'budgeted' | 'rolledOver'>): number {
  const total = line.budgeted + line.rolledOver;
  if (total > 0) return line.spent / total;
  return line.spent > 0 || total < 0 ? 2 : 0;
}

/** Over by at least what the amount shows: a few cents too much is "$0 left", never "$0 over". */
export function isOver(available: number): boolean {
  return available < 0 && Math.round(-available / 100) > 0;
}

/** "$160 of $200", and what last month's rollover did to it. */
export function spentOfText(line: BudgetLine, currency: CurrencyCode): string {
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const spent = `${money(line.spent)} of ${money(line.budgeted)}`;
  if (!line.rollover || line.rolledOver === 0) return spent;
  return line.rolledOver > 0
    ? `${spent}, plus ${money(line.rolledOver)} rolled over`
    : `${spent}, less ${money(-line.rolledOver)} overspent before`;
}

/** One category's budget: what is left, and a bar coloured by pace. Opens the category. */
export function BudgetLineRow({
  line,
  category,
  currency,
  marker,
  onPress,
}: {
  line: BudgetLine;
  category: Category | undefined;
  currency: CurrencyCode;
  /** How far through the month it is, 0 to 1. */
  marker: number;
  onPress: () => void;
}) {
  const over = isOver(line.available);
  const name = category?.name ?? line.categoryId;
  const left = formatMoney(Math.abs(line.available), currency, { cents: 'never' });
  return (
    <PressableRow
      accessibilityLabel={`${name}, ${left} ${over ? 'over' : 'left'}, ${spentOfText(line, currency)}`}
      onPress={onPress}
      pressHaptic="tap"
      testID={`budget-${line.categoryId}`}
    >
      <View style={styles.line}>
        <IconBadge icon={category?.icon ?? 'circle'} color={category?.color ?? 'c1'} />
        <View style={styles.body}>
          <View style={styles.top}>
            <Text variant="bodyStrong" numberOfLines={1} style={styles.name}>
              {name}
            </Text>
            <MoneyText
              amount={Math.abs(line.available)}
              currency={currency}
              tone={over ? 'danger' : 'default'}
              format={{ cents: 'never' }}
            />
            <Text variant="caption" tone={over ? 'danger' : 'muted'}>
              {over ? 'over' : 'left'}
            </Text>
          </View>
          <ProgressBar
            value={usedShare(line)}
            // A fixed bill is paid in one go: how far the month is says nothing about it.
            marker={line.flexType === 'fixed' ? undefined : marker}
            pace
            accessibilityLabel={`${name} budget used`}
          />
          <Text variant="caption" tone="muted" numeric numberOfLines={1}>
            {spentOfText(line, currency)}
          </Text>
        </View>
      </View>
    </PressableRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  body: { flex: 1, gap: theme.space.xs },
  top: { flexDirection: 'row', alignItems: 'baseline', gap: theme.space.xs },
  name: { flex: 1 },
}));
