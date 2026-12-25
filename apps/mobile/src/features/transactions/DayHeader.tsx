import { View } from 'react-native';
import type { LocalDate } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import type { Lookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { dayTotal } from './dayTotal';

/** "Today" on the left, what the day came to on the right. */
export function DayHeader({
  title,
  date,
  lookups,
  showTotal = true,
}: {
  title: string;
  date: LocalDate;
  lookups: Lookups;
  /** false while a search or filter hides some of the day's rows. */
  showTotal?: boolean;
}) {
  const data = useFinance();
  const { reportCurrency } = useMoneyDisplay();
  const total = showTotal ? dayTotal(data, lookups.treatment, date, reportCurrency) : 0;
  return (
    <View style={styles.header}>
      <Text variant="label" tone="muted" style={styles.title}>
        {title}
      </Text>
      {total !== 0 ? (
        <MoneyText
          amount={total}
          currency={reportCurrency}
          size="small"
          tone="muted"
          format={{ sign: total > 0 ? 'always' : 'negative' }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.lg,
    paddingBottom: theme.space.xs,
  },
  title: { flex: 1 },
}));
