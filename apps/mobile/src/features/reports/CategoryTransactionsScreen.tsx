import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  formatShortDate,
  UNCATEGORIZED,
  type LocalDate,
  type Transaction,
} from '@manaclaude/shared';
import { Card } from '../../design/components/Card';
import { EmptyState } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { BackAction } from '../planning/BackAction';
import { describeTransaction } from '../transactions/display';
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

  return (
    <Screen
      title={name}
      subtitle={`${formatShortDate(from, today)} to ${formatShortDate(to, today)}`}
      actions={
        <HStack gap="xs">
          <BackAction fallback="/reports" />
          <CurrencyChip />
        </HStack>
      }
      testID="screen-cash-flow-category"
    >
      <Card>
        <VStack gap="xxs">
          <Text variant="label" tone="muted">
            {`${side === 'income' ? 'Income' : 'Spending'}, ${txns.length} transaction${txns.length === 1 ? '' : 's'}`}
          </Text>
          <MoneyText
            amount={side === 'income' ? total : -total}
            currency={currency}
            size="large"
            testID="category-total"
          />
        </VStack>
      </Card>
      {txns.length === 0 ? (
        <EmptyState
          icon="list"
          title="No transactions"
          message="Nothing in this category counts for this period."
          testID="category-empty"
        />
      ) : (
        <Card padding="none">
          {txns.map((t) => (
            <TransactionRow
              key={t.id}
              row={describeTransaction(t, lookups)}
              lookups={lookups}
              onPress={() => setOpen(t)}
            />
          ))}
        </Card>
      )}
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
    </Screen>
  );
}
