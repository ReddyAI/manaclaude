import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View, type TextInputInstance } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip, TextField } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { HStack, ListInset } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { breakpoints } from '../../design/themes';
import { useBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import { useTabReselect } from '../../navigation/tabReselect';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { CashQuickAddButton } from './CashQuickAdd';
import { DayHeader } from './DayHeader';
import { totalOf } from './dayTotal';
import { groupByDay, isListed, type TransactionListItem } from './display';
import { receiptsToAttach } from './receiptInbox';
import { ReviewQueueList } from './ReviewQueue';
import { reviewCount } from './reviewQueue';
import { TransactionDetailSheet } from './TransactionDetailSheet';
import { TransactionRow } from './TransactionRow';
import { TransactionsTable } from './TransactionsTable';
import { openSuggestions } from './transfers';

type Filter = 'all' | 'review' | 'pending';

/**
 * Transactions: search, one strip of filters, and the list by day with what
 * each day came to. Wide screens get a table with bulk select; the detail
 * opens beside it. "To review" turns the list into the review queue.
 */
export function TransactionsScreen({
  testID = 'screen-transactions',
  shortcuts = true,
}: {
  /** Another id when it sits behind a transaction opened by its address. */
  testID?: string;
  /** false when another sheet covers the screen (the table's keyboard shortcuts). */
  shortcuts?: boolean;
} = {}) {
  const refreshControl = useRefreshControl();
  useBackendStatus();
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const { theme } = useUnistyles();
  const { reportCurrency } = useMoneyDisplay();
  const { width } = useWindowDimensions();
  const [query, setQuery] = useState('');
  // Typing stays quick on a long history: the list catches up a moment later.
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<Transaction | null>(null);
  const search = useRef<TextInputInstance>(null);
  const list = useRef<FlashListRef<TransactionListItem>>(null);
  // The table needs room for its five columns beside the sidebar.
  const table = width >= (theme.layout.denseTables ? breakpoints.md : breakpoints.lg);

  const q = deferredQuery.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q && filter !== 'pending') return data.transactions;
    return data.transactions.filter((t) => {
      if (filter === 'pending' && !t.pending) return false;
      if (!q) return true;
      const category = t.categoryId ? lookups.categoriesById.get(t.categoryId)?.name : '';
      return `${t.name} ${t.rawName} ${category ?? ''}`.toLowerCase().includes(q);
    });
  }, [data.transactions, filter, q, lookups]);

  const items = useMemo(() => groupByDay(filtered, lookups, today), [filtered, lookups, today]);
  const toReview = useMemo(
    () => reviewCount(data.transactions, lookups),
    [data.transactions, lookups],
  );
  const reviewing = filter === 'review';
  const narrowed = q !== '' || filter === 'pending';
  const possible = useMemo(() => openSuggestions(data).length, [data]);
  const toAttach = useMemo(() => receiptsToAttach(data).length, [data]);
  const found = useMemo(
    () =>
      narrowed
        ? {
            count: filtered.filter((t) => isListed(t, lookups)).length,
            total: totalOf(filtered, data, lookups.treatment, reportCurrency),
          }
        : null,
    [narrowed, filtered, data, lookups, reportCurrency],
  );

  useTabReselect(testID === 'screen-transactions' ? 'transactions' : undefined, () => {
    void list.current?.scrollToOffset({ offset: 0, animated: true });
  });

  const renderItem = useCallback(
    ({ item }: { item: TransactionListItem }) =>
      item.type === 'header' ? (
        <DayHeader title={item.title} date={item.date} lookups={lookups} showTotal={!narrowed} />
      ) : (
        <TransactionRow row={item} lookups={lookups} onOpen={setOpen} />
      ),
    [lookups, narrowed],
  );

  return (
    <Screen
      title="Transactions"
      actions={<CurrencyChip />}
      scroll={false}
      overlay={reviewing ? null : <CashQuickAddButton />}
      testID={testID}
    >
      <View style={styles.controls}>
        {reviewing ? null : (
          <View style={styles.inset}>
            <TextField
              icon="search"
              placeholder="Search name, category or bank text"
              value={query}
              onChangeText={setQuery}
              inputRef={search}
              accessibilityLabel="Search transactions"
            />
          </View>
        )}
        <ChipRow inset="none">
          <Chip label="All" selected={filter === 'all'} onPress={() => setFilter('all')} />
          <Chip
            label={`To review · ${toReview}`}
            selected={filter === 'review'}
            onPress={() => setFilter('review')}
          />
          <Chip
            label="Pending"
            selected={filter === 'pending'}
            onPress={() => setFilter('pending')}
          />
          {possible > 0 ? (
            <Chip
              label={`Possible transfers · ${possible}`}
              icon="link"
              onPress={() => goTo('/transactions/transfers')}
              testID="open-possible-transfers"
            />
          ) : null}
          {toAttach > 0 && canSaveToBackend() ? (
            <Chip
              label={`Receipts to attach · ${toAttach}`}
              icon="receipt"
              onPress={() => goTo('/transactions/receipts')}
              testID="open-receipts-to-attach"
            />
          ) : null}
          {possible === 0 && canSaveToBackend() ? (
            <Chip
              label="Find transfers"
              icon="link"
              onPress={() => goTo('/transactions/transfers')}
              testID="open-find-transfers"
            />
          ) : null}
          {canSaveToBackend() ? (
            <Chip
              label="Amazon orders"
              icon="shopping-bag"
              onPress={() => goTo('/orders')}
              testID="open-amazon-orders"
            />
          ) : null}
        </ChipRow>
        {found && found.count > 0 && !reviewing ? (
          <View style={styles.inset}>
            <HStack justify="space-between">
              <Text variant="label" tone="muted" testID="transactions-found">
                {found.count === 1 ? '1 transaction' : `${found.count} transactions`}
              </Text>
              <MoneyText
                amount={found.total}
                currency={reportCurrency}
                size="small"
                tone="muted"
                format={{ sign: found.total > 0 ? 'always' : 'negative' }}
              />
            </HStack>
          </View>
        ) : null}
      </View>
      {reviewing ? (
        <ReviewQueueList />
      ) : items.length === 0 ? (
        q === '' && filter === 'all' ? (
          <EmptyState
            icon="list"
            title="No transactions yet"
            message="They appear here after a sync, an import or a cash entry."
            testID="transactions-empty"
          />
        ) : (
          <EmptyState
            icon="search"
            title="Nothing matches"
            message="Try a different search or filter."
            testID="transactions-no-match"
          />
        )
      ) : table ? (
        <TransactionsTable
          transactions={filtered}
          lookups={lookups}
          onOpen={setOpen}
          onFocusSearch={() => search.current?.focus()}
          shortcuts={shortcuts && open === null}
        />
      ) : (
        <ListInset>
          <FlashList
            ref={list}
            data={items}
            refreshControl={refreshControl}
            keyExtractor={(i) => i.key}
            getItemType={(i) => i.type}
            contentContainerStyle={styles.listContent}
            renderItem={renderItem}
          />
        </ListInset>
      )}
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  controls: { gap: theme.space.md, paddingBottom: theme.space.sm },
  inset: { paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl } },
  listContent: { paddingBottom: rt.insets.bottom + theme.size.tabBarHeight + theme.space.xl },
}));
