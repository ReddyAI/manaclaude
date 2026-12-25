import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  formatDayHeader,
  formatShortDate,
  UNCATEGORIZED,
  type LocalDate,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { EmptyState } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { ListInset } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { DayHeader } from '../transactions/DayHeader';
import { describeTransaction, type TransactionListItem } from '../transactions/display';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { TransactionRow } from '../transactions/TransactionRow';
import { transactionsForCategory } from './cashFlow';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The transactions behind one category's amount in the cash-flow report, for
 * the same period: opened from a breakdown row at /reports/transactions.
 */
export function CategoryTransactionsScreen() {
  const params = useLocalSearchParams<{
    category?: string;
    side?: string;
    from?: string;
    to?: string;
  }>();
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const [open, setOpen] = useState<Transaction | null>(null);

  const categoryId = params.category || UNCATEGORIZED;
  const side = params.side === 'income' ? 'income' : 'spending';
  const from: LocalDate =
    params.from && DATE.test(params.from) ? params.from : `${today.slice(0, 7)}-01`;
  const to: LocalDate = params.to && DATE.test(params.to) ? params.to : today;
  const name = lookups.categoriesById.get(categoryId)?.name ?? 'Uncategorized';

  const txns = useMemo(
    () =>
      transactionsForCategory(data, lookups.treatment, { from, to, categoryId, side, currency }),
    [data, lookups, from, to, categoryId, side, currency],
  );
  const total = useMemo(
    () =>
      txns.reduce((s, t) => s + (display.convert(t.amount, t.currency, currency, t.date) ?? 0), 0),
    [txns, display, currency],
  );

  // Its own grouping: a part of a split counts here on its own, which the main list hides.
  const items = useMemo<TransactionListItem[]>(() => {
    const out: TransactionListItem[] = [];
    let day = '';
    for (const t of txns) {
      if (t.date !== day) {
        day = t.date;
        out.push({
          type: 'header',
          key: `h_${day}`,
          title: formatDayHeader(day, today),
          date: day,
        });
      }
      out.push({ type: 'row', ...describeTransaction(t, lookups) });
    }
    return out;
  }, [txns, lookups, today]);

  return (
    <Screen
      title={name}
      back="/reports"
      actions={<CurrencyChip />}
      scroll={false}
      width="narrow"
      testID="screen-cash-flow-category"
    >
      <ListInset>
        <FlashList
          data={items}
          keyExtractor={(i) => i.key}
          getItemType={(i) => i.type}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.header}>
              <Hero
                label={`${side === 'income' ? 'Income' : 'Spending'}, ${txns.length} transaction${txns.length === 1 ? '' : 's'}`}
                trailing={
                  <Text variant="label" tone="muted" numeric>
                    {`${formatShortDate(from, today)} to ${formatShortDate(to, today)}`}
                  </Text>
                }
              >
                <MoneyText
                  amount={side === 'income' ? total : -total}
                  currency={currency}
                  size="hero"
                  testID="category-total"
                />
              </Hero>
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="list"
              title="No transactions"
              message="Nothing in this category counts for this period."
              testID="category-empty"
            />
          }
          renderItem={({ item }) =>
            item.type === 'header' ? (
              <DayHeader title={item.title} date={item.date} lookups={lookups} showTotal={false} />
            ) : (
              <TransactionRow row={item} lookups={lookups} onOpen={setOpen} />
            )
          }
        />
      </ListInset>
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  header: { paddingTop: theme.space.md, paddingHorizontal: theme.space.lg },
  listContent: { paddingBottom: rt.insets.bottom + theme.size.tabBarHeight + theme.space.xl },
}));
