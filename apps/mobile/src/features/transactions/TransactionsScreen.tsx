import type { FlashListRef } from '@shopify/flash-list';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native';
import type { FilterFlag, Transaction, TransactionFilter } from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip, TextField } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { Icon } from '../../design/components/Icon';
import { HStack, ListInset } from '../../design/components/Layout';
import { List } from '../../design/components/List';
import { MoneyText } from '../../design/components/MoneyText';
import { PressableScale } from '../../design/components/PressableScale';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { breakpoints } from '../../design/themes';
import { useOpened } from '../../design/useOpened';
import { useBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { cornerRoom } from '../../design/corner';
import { useHoldTabs } from '../../navigation/holdTabs';
import { goTo } from '../../navigation/navigate';
import { useTabReselect } from '../../navigation/tabReselect';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { BulkBar } from './BulkBar';
import { CashQuickAddButton } from './CashQuickAdd';
import { DayHeader } from './DayHeader';
import { groupByDay, isListed, type TransactionListItem } from './display';
import { FilterSheet } from './FilterSheet';
import {
  filterChips,
  findTransactions,
  isFiltering,
  noFilter,
  sameFilter,
  suggestedName,
  viewFilter,
} from './filters';
import { receiptsToAttach } from './receiptInbox';
import { ReviewQueueList } from './ReviewQueue';
import { reviewCount } from './reviewQueue';
import { TransactionDetailSheet } from './TransactionDetailSheet';
import { TransactionRow } from './TransactionRow';
import { TransactionsTable } from './TransactionsTable';
import { openSuggestions } from './transfers';
import { ViewSheet } from './ViewSheet';

/** A list opened from a chart or a total: it starts with that filter, under its own title. */
export interface OpenedList {
  title: string;
  filter: TransactionFilter;
}

const PENDING: FilterFlag = 'pending';
const NOTHING_PICKED: ReadonlySet<string> = new Set();

/**
 * Transactions: search, filters and saved views, and the list by day with
 * what each day came to. Wide screens get a table; the detail opens beside
 * it. A long press selects, to change many at once. "To review" turns the
 * list into the review queue.
 */
export function TransactionsScreen({
  testID = 'screen-transactions',
  shortcuts = true,
  opened,
}: {
  /** Another id when it sits behind a transaction opened by its address. */
  testID?: string;
  /** false when another sheet covers the screen (the table's keyboard shortcuts). */
  shortcuts?: boolean;
  opened?: OpenedList;
} = {}) {
  const refreshControl = useRefreshControl();
  useBackendStatus();
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const { theme } = useUnistyles();
  const { reportCurrency } = useMoneyDisplay();
  const { savedViews = [] } = useSettings();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState(() => opened?.filter ?? noFilter(reportCurrency));
  // Typing stays quick on a long history: the list catches up a moment later.
  const shown = useDeferredValue(filter);
  const [reviewing, setReviewing] = useState(false);
  const [open, setOpen] = useState<Transaction | null>(null);
  const [filtering, setFiltering] = useState(false);
  const filterOpened = useOpened(filtering);
  const [summing, setSumming] = useState(false);
  const viewOpened = useOpened(summing);
  /** The view last tapped, so a changed filter can be saved back into it. */
  const [startedFrom, setStartedFrom] = useState<string | null>(null);
  /** Selected ids on a phone; null while not selecting. The table keeps its own. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [selectAll, setSelectAll] = useState(0);
  const search = useRef<TextInputInstance>(null);
  const list = useRef<FlashListRef<TransactionListItem>>(null);
  // The table needs room for its five columns beside the sidebar.
  const table = width >= (theme.layout.denseTables ? breakpoints.md : breakpoints.lg);

  const found = useMemo(
    () => findTransactions(data, lookups, shown, today),
    [data, lookups, shown, today],
  );
  const items = useMemo(
    () => groupByDay(found.rows, lookups, today, { partial: found.partial }),
    [found, lookups, today],
  );
  const toReview = useMemo(
    () => reviewCount(data.transactions, lookups),
    [data.transactions, lookups],
  );
  const narrowed = isFiltering(shown);
  const possible = useMemo(() => openSuggestions(data).length, [data]);
  const toAttach = useMemo(() => receiptsToAttach(data).length, [data]);
  const display = useMoneyDisplay();
  const listed = useMemo(
    () => (narrowed ? found.rows.filter((t) => isListed(t, lookups)).length : 0),
    [narrowed, found, lookups],
  );
  const total = useMemo(
    () => (narrowed ? display.total(found.counted) : { amount: 0, currency: reportCurrency }),
    [narrowed, found, display, reportCurrency],
  );

  // The words in the search box are on screen already; the rest shows as chips.
  const parts = { ...filter, text: '' };
  const chips = filterChips(filter, lookups, data.tags, today);
  const view = savedViews.find((v) => sameFilter(v.filter, filter));
  const from = view ? undefined : savedViews.find((v) => v.id === startedFrom);
  const onlyPending = sameFilter(parts, { flags: [PENDING] });

  const show = (next: TransactionFilter) => {
    setReviewing(false);
    setPicked(null);
    setFilter(next);
  };

  useTabReselect(testID === 'screen-transactions' && !opened ? 'transactions' : undefined, () => {
    void list.current?.scrollToOffset({ offset: 0, animated: true });
  });

  // Back ends the selection before it leaves the screen.
  const selecting = picked !== null && !table && !reviewing;
  useHoldTabs(selecting, 'transactions');
  useEffect(() => {
    if (!selecting || Platform.OS !== 'android') return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setPicked(null);
      return true;
    });
    return () => back.remove();
  }, [selecting]);
  const toggle = useCallback((txn: Transaction) => {
    haptic('selection');
    setPicked((before) => {
      const next = new Set(before ?? NOTHING_PICKED);
      if (next.has(txn.id)) next.delete(txn.id);
      else next.add(txn.id);
      return next.size === 0 ? null : next;
    });
  }, []);
  const chosen = useMemo(
    () => (selecting && picked ? found.rows.filter((t) => picked.has(t.id)) : []),
    [selecting, picked, found],
  );
  const pickAll = () => {
    if (table) setSelectAll((n) => n + 1);
    else setPicked(new Set(found.rows.filter((t) => isListed(t, lookups)).map((t) => t.id)));
  };

  const renderItem = useCallback(
    ({ item }: { item: TransactionListItem }) =>
      item.type === 'header' ? (
        <DayHeader title={item.title} date={item.date} lookups={lookups} showTotal={!narrowed} />
      ) : (
        <TransactionRow
          row={item}
          lookups={lookups}
          onOpen={picked ? toggle : setOpen}
          onHold={toggle}
          picked={picked ? picked.has(item.key) : undefined}
        />
      ),
    [lookups, narrowed, picked, toggle],
  );

  return (
    <Screen
      title={opened?.title ?? 'Transactions'}
      back={opened ? '/transactions' : undefined}
      actions={<CurrencyChip />}
      scroll={false}
      overlay={reviewing || selecting || opened ? null : <CashQuickAddButton />}
      quiet={reviewing || selecting}
      testID={testID}
    >
      <View style={styles.controls}>
        {reviewing ? null : (
          <View style={styles.search}>
            <View style={styles.field}>
              <TextField
                icon="search"
                placeholder="Search name, note or amount"
                value={filter.text}
                onChangeText={(text) => setFilter({ ...filter, text })}
                inputRef={search}
                accessibilityLabel="Search transactions"
              />
            </View>
            <IconButton
              icon="sliders-horizontal"
              variant={isFiltering(parts) ? 'primary' : 'secondary'}
              size="lg"
              accessibilityLabel={
                isFiltering(parts) ? `Filter, ${chips.length} on` : 'Filter transactions'
              }
              onPress={() => setFiltering(true)}
              testID="open-filter"
            />
          </View>
        )}
        <ChipRow inset="none" testID="transactions-strip">
          {reviewing || view || onlyPending
            ? null
            : chips.map((c) => (
                <Chip
                  key={c.key}
                  label={c.label}
                  trailingIcon="x"
                  selected
                  accessibilityLabel={`Take out the filter ${c.label}`}
                  onPress={() => show(c.without)}
                  testID={`filter-chip-${c.key}`}
                />
              ))}
          <Chip
            label="All"
            selected={!reviewing && !isFiltering(parts)}
            onPress={() => show({ ...noFilter(reportCurrency), text: filter.text })}
          />
          {opened ? null : (
            <Chip
              label={`To review · ${toReview}`}
              selected={reviewing}
              onPress={() => {
                setPicked(null);
                setReviewing(true);
              }}
            />
          )}
          {savedViews.map((v) => {
            const on = !reviewing && view?.id === v.id;
            const apply = () => {
              setStartedFrom(v.id);
              show(viewFilter(v, reportCurrency));
            };
            const about = () => {
              apply();
              setSumming(true);
            };
            return (
              <Chip
                key={v.id}
                label={v.name}
                icon="bookmark"
                selected={on}
                onPress={() => (on ? show(noFilter(reportCurrency)) : apply())}
                onLongPress={about}
                accessibilityActions={[{ name: 'longpress', label: 'Rename or delete' }]}
                onAccessibilityAction={(e) => {
                  if (e.nativeEvent.actionName === 'longpress') about();
                }}
                testID={`saved-view-${v.id}`}
              />
            );
          })}
          {opened ? null : (
            <Chip
              label="Pending"
              selected={!reviewing && onlyPending}
              onPress={() =>
                show(
                  onlyPending
                    ? { ...noFilter(reportCurrency), text: filter.text }
                    : { ...noFilter(reportCurrency), text: filter.text, flags: [PENDING] },
                )
              }
            />
          )}
          {possible > 0 && !opened ? (
            <Chip
              label={`Possible transfers · ${possible}`}
              icon="link"
              onPress={() => goTo('/transactions/transfers')}
              testID="open-possible-transfers"
            />
          ) : null}
          {toAttach > 0 && !opened && canSaveToBackend() ? (
            <Chip
              label={`Receipts to attach · ${toAttach}`}
              icon="receipt"
              onPress={() => goTo('/transactions/receipts')}
              testID="open-receipts-to-attach"
            />
          ) : null}
          {possible === 0 && !opened && canSaveToBackend() ? (
            <Chip
              label="Find transfers"
              icon="link"
              onPress={() => goTo('/transactions/transfers')}
              testID="open-find-transfers"
            />
          ) : null}
          {canSaveToBackend() && !opened ? (
            <Chip
              label="Orders"
              icon="shopping-bag"
              onPress={() => goTo('/orders')}
              testID="open-orders"
            />
          ) : null}
        </ChipRow>
        {listed > 0 && !reviewing ? (
          <View style={styles.inset}>
            <PressableScale
              onPress={() => setSumming(true)}
              pressHaptic="tap"
              accessibilityLabel={`${listed} found. What they add up to, and what to do with them.`}
              testID="open-view"
            >
              <HStack justify="space-between">
                <Text variant="label" tone="muted" testID="transactions-found">
                  {listed === 1 ? '1 transaction' : `${listed} transactions`}
                </Text>
                <HStack gap="xs">
                  <MoneyText
                    amount={total.amount}
                    currency={total.currency}
                    size="small"
                    tone="muted"
                    format={{ sign: total.amount > 0 ? 'always' : 'negative' }}
                  />
                  <Icon name="chevron-right" size="sm" tone="faint" />
                </HStack>
              </HStack>
            </PressableScale>
          </View>
        ) : null}
      </View>
      {reviewing ? (
        <ReviewQueueList />
      ) : items.length === 0 ? (
        !isFiltering(filter) ? (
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
            message={
              isFiltering(parts) ? 'Take out one of the filters above.' : 'Try a different search.'
            }
            actionLabel={isFiltering(parts) ? 'Clear the filter' : undefined}
            onAction={() => show({ ...noFilter(reportCurrency), text: filter.text })}
            testID="transactions-no-match"
          />
        )
      ) : table ? (
        <TransactionsTable
          transactions={found.rows}
          counted={found.counted}
          partial={found.partial}
          lookups={lookups}
          onOpen={setOpen}
          onFocusSearch={() => search.current?.focus()}
          shortcuts={shortcuts && open === null && !filtering && !summing}
          selectAll={selectAll}
        />
      ) : (
        <>
          <ListInset>
            <List
              ref={list}
              data={items}
              extraData={picked}
              refreshControl={refreshControl}
              keyExtractor={(i) => i.key}
              getItemType={(i) => i.type}
              contentContainerStyle={styles.listContent}
              renderItem={renderItem}
            />
          </ListInset>
          {selecting ? (
            <BulkBar
              transactions={chosen}
              counted={found.counted}
              lookups={lookups}
              onClear={() => setPicked(null)}
              foot={opened !== undefined}
            />
          ) : null}
        </>
      )}
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
      {filterOpened ? (
        <FilterSheet
          visible={filtering}
          filter={filter}
          onApply={show}
          onClose={() => setFiltering(false)}
        />
      ) : null}
      {viewOpened ? (
        <ViewSheet
          visible={summing}
          onClose={() => setSumming(false)}
          filter={filter}
          view={view}
          from={from}
          suggested={suggestedName(chips, filter.text)}
          counted={found.counted}
          rows={listed}
          onOpen={setOpen}
          onSelectAll={pickAll}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  controls: { gap: theme.space.md, paddingBottom: theme.space.sm },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl },
  },
  field: { flex: 1, minWidth: 0 },
  inset: { paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl } },
  listContent: { paddingBottom: rt.insets.bottom + cornerRoom(theme) },
}));
