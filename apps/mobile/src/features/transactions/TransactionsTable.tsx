import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { formatShortDate, type Category, type Transaction } from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Icon } from '../../design/components/Icon';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import type { Lookups } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { selectedNoRateText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { markAllReviewed, setCategory, setReviewed } from './actions';
import { CategoryPicker } from './CategoryPicker';
import { describeTransaction, isListed, sameRow, type TransactionListRow } from './display';
import { moveHighlight, TABLE_SHORTCUTS, type TableKeyAction } from './tableKeys';
import { useTableKeys } from './useTableKeys';

/**
 * Spreadsheet-style table for wide screens: resizable columns (drag a header
 * edge; the name takes the room left over), bulk-select with a running total
 * and one-click review on the right. On the web it also answers keyboard
 * shortcuts (tableKeys.ts; ? lists them).
 */

type ColumnKey = 'date' | 'name' | 'category' | 'account' | 'amount';
type Widths = Record<ColumnKey, number>;

interface ColumnDef {
  key: ColumnKey;
  title: string;
  /** Initial width as a multiple of the theme's touch target. */
  units: number;
  align?: 'right';
}

const COLUMNS: ColumnDef[] = [
  { key: 'date', title: 'Date', units: 2 },
  { key: 'name', title: 'Name', units: 6 },
  { key: 'category', title: 'Category', units: 4 },
  { key: 'account', title: 'Account', units: 4 },
  { key: 'amount', title: 'Amount', units: 3, align: 'right' },
];

function ResizeHandle({ onResize }: { onResize: (dx: number) => void }) {
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 1,
    onUpdate: (e) => onResize(e.changeX),
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.handle} accessibilityLabel="Resize column" />
    </GestureDetector>
  );
}

interface TableRowProps {
  row: TransactionListRow;
  category: Category | undefined;
  account: string | undefined;
  widths: Widths;
  selected: boolean;
  /** Where the keyboard is. */
  highlighted: boolean;
  /** Two currencies, one under the other, need a taller line. */
  both: boolean;
  onOpen: (t: Transaction) => void;
  onToggle: (key: string) => void;
}

function sameProps(a: TableRowProps, b: TableRowProps): boolean {
  return (
    sameRow(a.row, b.row) &&
    a.category === b.category &&
    a.account === b.account &&
    a.widths === b.widths &&
    a.selected === b.selected &&
    a.highlighted === b.highlighted &&
    a.both === b.both &&
    a.onOpen === b.onOpen &&
    a.onToggle === b.onToggle
  );
}

/** One line of the table. An arrow key redraws the two lines it touches, not the page. */
const TableRow = memo(function TableRow({
  row,
  category,
  account,
  widths,
  selected,
  highlighted,
  both,
  onOpen,
  onToggle,
}: TableRowProps) {
  const { theme } = useUnistyles();
  const { txn, transfer } = row;
  return (
    <Pressable
      onPress={() => onOpen(txn)}
      style={styles.row(selected, highlighted, both)}
      accessibilityLabel={row.title}
      accessibilityState={{ selected: highlighted }}
      testID={`txn-${txn.id}`}
    >
      <Pressable
        onPress={() => onToggle(row.key)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={`Select ${row.title}`}
        style={styles.checkCell}
      >
        <View style={styles.checkbox(selected)}>
          {selected ? <Icon name="check" size="xs" tone="onAccent" /> : null}
        </View>
      </Pressable>
      <View style={styles.cell(widths.date)}>
        <Text variant="body" tone="muted" numeric numberOfLines={1}>
          {formatShortDate(txn.date)}
        </Text>
      </View>
      <View style={[styles.cell(widths.name, undefined, true), styles.nameCell]}>
        <View style={styles.mark}>
          {transfer ? (
            <Icon name="link" size="xs" tone="muted" />
          ) : !txn.reviewed ? (
            <View style={styles.unreviewed} accessibilityLabel="Not reviewed" />
          ) : null}
        </View>
        <Text variant="bodyStrong" numberOfLines={1} style={styles.nameText}>
          {row.title}
        </Text>
      </View>
      <View style={[styles.cell(widths.category), styles.nameCell]}>
        {transfer ? null : (
          <Icon
            name={category?.icon ?? 'circle'}
            size="xs"
            color={theme.colors.category[category?.color ?? 'c12']}
          />
        )}
        <Text
          variant="body"
          tone={category || transfer ? 'default' : 'pending'}
          numberOfLines={1}
          style={styles.nameText}
        >
          {transfer ? row.subtitle : (category?.name ?? 'Uncategorized')}
        </Text>
      </View>
      <View style={styles.cell(widths.account)}>
        <Text variant="body" tone="muted" numberOfLines={1}>
          {account}
        </Text>
      </View>
      <View style={styles.cell(widths.amount, 'right')}>
        <Amount
          amount={txn.amount}
          currency={txn.currency}
          date={txn.date}
          colorize={transfer ? 'none' : 'flow'}
        />
      </View>
      {txn.reviewed ? (
        <View style={styles.checkCell} />
      ) : (
        <Pressable
          onPress={() => {
            haptic('confirm');
            setReviewed(txn.id, true);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${row.title} reviewed`}
          style={styles.reviewCell}
          testID={`table-review-${txn.id}`}
        >
          <Icon name="check" size="sm" tone="muted" />
        </Pressable>
      )}
    </Pressable>
  );
}, sameProps);

export function TransactionsTable({
  transactions,
  lookups,
  onOpen,
  onFocusSearch,
  shortcuts = true,
}: {
  transactions: readonly Transaction[];
  lookups: Lookups;
  onOpen: (t: Transaction) => void;
  /** Puts the cursor in the screen's search box (the / shortcut). */
  onFocusSearch?: () => void;
  /** false while something covers the table, such as the detail sheet. */
  shortcuts?: boolean;
}) {
  const { theme } = useUnistyles();
  const display = useMoneyDisplay();
  const minWidth = theme.size.touchTarget * 1.5;
  const [widths, setWidths] = useState<Widths>(
    () =>
      Object.fromEntries(COLUMNS.map((c) => [c.key, c.units * theme.size.touchTarget])) as Widths,
  );
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(
    () =>
      transactions.filter((t) => isListed(t, lookups)).map((t) => describeTransaction(t, lookups)),
    [transactions, lookups],
  );
  const selectedTotal = useMemo(
    () =>
      display.total(
        rows
          .filter((r) => selected.has(r.key))
          .map((r) => ({ amount: r.txn.amount, currency: r.txn.currency, date: r.txn.date })),
      ),
    [rows, selected, display],
  );

  const selectedNoRate = useMemo(
    () =>
      selectedNoRateText(
        rows.filter(
          (r) =>
            selected.has(r.key) &&
            display.convert(r.txn.amount, r.txn.currency, display.reportCurrency, r.txn.date) ===
              null,
        ).length,
        display.reportCurrency,
      ),
    [rows, selected, display],
  );

  const toggle = useCallback((id: string) => {
    haptic('selection');
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const allSelected = rows.length > 0 && selected.size === rows.length;

  const listRef = useRef<FlashListRef<TransactionListRow>>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [picking, setPicking] = useState<Transaction | null>(null);
  const [help, setHelp] = useState(false);
  const highlightIndex = highlight === null ? -1 : rows.findIndex((r) => r.key === highlight);
  const highlighted = highlightIndex >= 0 ? rows[highlightIndex] : undefined;

  const onKey = (action: TableKeyAction): boolean => {
    // A sheet over the table takes only Escape (and ? closes the help).
    if (help) {
      if (action !== 'escape' && action !== 'help') return false;
      setHelp(false);
      return true;
    }
    if (picking) {
      if (action !== 'escape') return false;
      setPicking(null);
      return true;
    }
    switch (action) {
      case 'down':
      case 'up': {
        const next = moveHighlight(
          highlightIndex >= 0 ? highlightIndex : null,
          action === 'down' ? 1 : -1,
          rows.length,
        );
        const row = next === null ? undefined : rows[next];
        if (next === null || !row) return false;
        setHighlight(row.key);
        listRef.current?.scrollToIndex({ index: next, viewPosition: 0.5 })?.catch(() => {});
        return true;
      }
      case 'open':
        if (!highlighted) return false;
        onOpen(highlighted.txn);
        return true;
      case 'toggle':
        if (!highlighted) return false;
        toggle(highlighted.key);
        return true;
      case 'review': {
        if (selected.size > 0) {
          const ids = rows.filter((r) => selected.has(r.key)).map((r) => r.txn.id);
          haptic('confirm');
          void markAllReviewed(ids);
          return true;
        }
        if (!highlighted) return false;
        haptic('confirm');
        const current = lookups.transactionsById.get(highlighted.txn.id) ?? highlighted.txn;
        setReviewed(current.id, !current.reviewed);
        return true;
      }
      case 'category':
        if (!highlighted || highlighted.transfer) return false;
        setPicking(highlighted.txn);
        return true;
      case 'search':
        if (!onFocusSearch) return false;
        onFocusSearch();
        return true;
      case 'escape':
        if (selected.size > 0) setSelected(new Set());
        else if (highlight !== null) setHighlight(null);
        else return false;
        return true;
      case 'help':
        setHelp(true);
        return true;
    }
  };
  useTableKeys(onKey, shortcuts);

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Pressable
          onPress={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.key)))}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: allSelected }}
          accessibilityLabel="Select all"
          style={styles.checkCell}
        >
          <View style={styles.checkbox(allSelected)}>
            {allSelected ? <Icon name="check" size="xs" tone="onAccent" /> : null}
          </View>
        </Pressable>
        {COLUMNS.map((c) => (
          <View key={c.key} style={styles.cell(widths[c.key], c.align, c.key === 'name')}>
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {c.title}
            </Text>
            <ResizeHandle
              onResize={(dx) =>
                setWidths((w) => ({ ...w, [c.key]: Math.max(minWidth, w[c.key] + dx) }))
              }
            />
          </View>
        ))}
        {/* Over the column of review buttons; it keeps its width where there is no keyboard. */}
        {Platform.OS === 'web' ? (
          <Pressable
            onPress={() => setHelp(true)}
            accessibilityRole="button"
            accessibilityLabel="Keyboard shortcuts"
            style={styles.checkCell}
            testID="table-shortcuts"
          >
            <Icon name="keyboard" size="sm" tone="muted" />
          </Pressable>
        ) : (
          <View style={styles.checkCell} />
        )}
      </View>
      <FlashList
        ref={listRef}
        data={rows}
        extraData={highlight}
        keyExtractor={(r) => r.key}
        renderItem={({ item }) => (
          <TableRow
            row={item}
            category={
              item.txn.categoryId ? lookups.categoriesById.get(item.txn.categoryId) : undefined
            }
            account={lookups.accountsById.get(item.txn.accountId)?.name}
            widths={widths}
            selected={selected.has(item.key)}
            highlighted={item.key === highlight}
            both={display.subCurrency !== null}
            onOpen={onOpen}
            onToggle={toggle}
          />
        )}
      />
      {selected.size > 0 ? (
        <View style={styles.footer}>
          <Text variant="label" testID="table-selected">
            {selectedNoRate
              ? `${selected.size} selected. ${selectedNoRate}`
              : `${selected.size} selected`}
          </Text>
          <MoneyText
            amount={selectedTotal.amount}
            currency={selectedTotal.currency}
            size="small"
            colorize="flow"
          />
        </View>
      ) : null}
      <CategoryPicker
        visible={picking !== null}
        onClose={() => setPicking(null)}
        selectedId={picking?.categoryId}
        onPick={(c) => {
          if (picking) setCategory(picking.id, c.id);
          haptic('confirm');
          setPicking(null);
        }}
      />
      <BottomSheet
        visible={help}
        onClose={() => setHelp(false)}
        title="Keyboard shortcuts"
        testID="table-shortcuts-help"
      >
        {TABLE_SHORTCUTS.map((s) => (
          <View key={s.keys} style={styles.shortcut}>
            <View style={styles.keyCap}>
              <Text variant="label" numeric>
                {s.keys}
              </Text>
            </View>
            <Text variant="body" tone="muted" style={styles.shortcutText}>
              {s.does}
            </Text>
          </View>
        ))}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  nameCell: { flexDirection: 'row', alignItems: 'center', gap: theme.space.xs },
  nameText: { flexShrink: 1 },
  mark: { width: theme.size.iconXs, alignItems: 'center' },
  unreviewed: {
    width: theme.size.dot,
    height: theme.size.dot,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  // The table's lines end where the search field above it does.
  wrap: { flex: 1, marginHorizontal: { xs: 0, md: theme.space.xl } },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: theme.size.tableRowHeight,
    borderBottomWidth: theme.size.hairline,
    borderColor: theme.colors.borderStrong,
  },
  row: (selected: boolean, highlighted: boolean, both: boolean) => ({
    flexDirection: 'row',
    alignItems: 'center',
    height: theme.size.tableRowHeight + (both ? theme.space.md : theme.space.none),
    borderBottomWidth: theme.size.hairline,
    borderColor: theme.colors.border,
    backgroundColor: selected ? theme.colors.accentMuted : 'transparent',
    _web: {
      _hover: { backgroundColor: selected ? theme.colors.accentMuted : theme.colors.pressed },
      // As in PressableRow: scrolling doesn't paint the other rows again.
      contain: 'paint',
    },
    outlineStyle: 'solid',
    outlineWidth: highlighted ? theme.size.focusRing : 0,
    outlineColor: theme.colors.focus,
    outlineOffset: -theme.size.focusRing,
  }),
  shortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingVertical: theme.space.xs,
  },
  keyCap: {
    minWidth: theme.size.touchTarget * 1.5,
    paddingHorizontal: theme.space.sm,
    paddingVertical: theme.space.xxs,
    borderRadius: theme.radius.sm,
    borderWidth: theme.size.hairline,
    borderColor: theme.colors.borderStrong,
    backgroundColor: theme.colors.surfaceSunken,
    alignItems: 'center',
  },
  shortcutText: { flex: 1 },
  checkCell: {
    width: theme.size.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
  },
  reviewCell: {
    width: theme.size.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    borderRadius: theme.radius.sm,
    _web: { _hover: { backgroundColor: theme.colors.fill } },
  },
  checkbox: (checked: boolean) => ({
    width: theme.size.iconSm,
    height: theme.size.iconSm,
    borderRadius: theme.radius.sm,
    borderWidth: theme.size.borderWidth,
    borderColor: checked ? theme.colors.accent : theme.colors.borderStrong,
    backgroundColor: checked ? theme.colors.accent : 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  }),
  cell: (width: number, align?: 'right', grows = false) => ({
    width,
    flexGrow: grows ? 1 : 0,
    flexShrink: grows ? 1 : 0,
    paddingHorizontal: theme.space.sm,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
  }),
  handle: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: theme.space.sm,
    borderRightWidth: theme.size.hairline,
    borderColor: theme.colors.borderStrong,
    cursor: 'col-resize',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.space.lg,
    height: theme.size.tableRowHeight,
    backgroundColor: theme.colors.surfaceRaised,
    borderTopWidth: theme.size.hairline,
    borderColor: theme.colors.border,
  },
}));
