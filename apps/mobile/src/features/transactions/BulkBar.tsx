import { useMemo, useState } from 'react';
import { View } from 'react-native';
import type { Transaction, TransactionKind } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { IconButton } from '../../design/components/Button';
import { ChipRow } from '../../design/components/ChipRow';
import { useWide } from '../../design/components/Columns';
import { Chip } from '../../design/components/Controls';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import type { Lookups } from '../../data/selectors';
import { selectedNoRateText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { SAVE_LABEL } from '../export/saveFile';
import { editMany } from './actions';
import { planBulk, skippedText, type BulkChange } from './bulk';
import { ownPart } from './display';
import { BulkTagsSheet } from './BulkTagsSheet';
import { CategoryPicker } from './CategoryPicker';
import { KIND_OPTIONS } from './edit';
import { exportTransactions } from './exportTransactions';
import { countedFor } from './filters';

type Asking = 'category' | 'tags' | 'kind' | null;

/**
 * What can be done with the selected transactions together: under the table on
 * a wide screen, above the tabs on a phone. The selection stays after a
 * change, so a category and a tag can go on one after the other.
 */
export function BulkBar({
  transactions,
  counted,
  lookups,
  onClear,
  foot = false,
}: {
  /** The selected ones, as they are now. */
  transactions: readonly Transaction[];
  /** What the list's total is made of; the selection's total is a part of it. */
  counted: readonly Transaction[];
  lookups: Lookups;
  onClear: () => void;
  /** Nothing is under it, so it leaves room for the phone's own strip. */
  foot?: boolean;
}) {
  const display = useMoneyDisplay();
  const wide = useWide();
  const [asking, setAsking] = useState<Asking>(null);
  const categoryOpened = useOpened(asking === 'category');
  const tagsOpened = useOpened(asking === 'tags');
  const kindOpened = useOpened(asking === 'kind');
  const [note, setNote] = useState<string | null>(null);

  const adding = useMemo(
    () => countedFor(transactions, counted, lookups),
    [transactions, counted, lookups],
  );
  const total = useMemo(() => display.total(adding), [adding, display]);
  const noRate = useMemo(
    () =>
      selectedNoRateText(
        adding.filter(
          (t) => display.convert(t.amount, t.currency, display.reportCurrency, t.date) === null,
        ).length,
        display.reportCurrency,
      ),
    [adding, display],
  );

  const apply = (change: BulkChange) => {
    const plan = planBulk(transactions, change, lookups);
    setAsking(null);
    setNote(skippedText(plan.skipped, change.type));
    haptic(plan.patches.size > 0 ? 'confirm' : 'reject');
    void editMany(plan, change);
  };
  const saveCsv = async () => {
    setNote(await exportTransactions(adding, 'selected transactions', display.reportCurrency));
  };
  const allOut = transactions.every((t) => t.excluded);
  const toReview = transactions.some((t) => !t.reviewed);

  const summary = (
    <View style={styles.summary}>
      <IconButton
        icon="x"
        size="sm"
        accessibilityLabel="Clear the selection"
        onPress={onClear}
        testID="bulk-clear"
      />
      <Text variant="label" testID="table-selected">
        {noRate ? `${transactions.length} selected. ${noRate}` : `${transactions.length} selected`}
      </Text>
      {wide ? null : <View style={styles.push} />}
      <MoneyText amount={total.amount} currency={total.currency} size="small" colorize="flow" />
    </View>
  );
  const actions = (
    <ChipRow inset="none" accessibilityLabel="Change the selected transactions">
      <Chip
        label="Category"
        icon="tag"
        onPress={() => setAsking('category')}
        testID="bulk-category"
      />
      <Chip label="Tags" icon="bookmark" onPress={() => setAsking('tags')} testID="bulk-tags" />
      {toReview ? (
        <Chip
          label="Reviewed"
          icon="check"
          accessibilityLabel="Mark the selected transactions reviewed"
          onPress={() => apply({ type: 'reviewed' })}
          testID="bulk-reviewed"
        />
      ) : null}
      <Chip
        label={allOut ? 'Count again' : 'Leave out'}
        icon={allOut ? 'eye' : 'eye-off'}
        accessibilityLabel={
          allOut
            ? 'Count the selected transactions in reports again'
            : 'Leave the selected transactions out of reports'
        }
        onPress={() => apply({ type: 'excluded', excluded: !allOut })}
        testID="bulk-exclude"
      />
      <Chip
        label="Kind"
        icon="arrow-left-right"
        onPress={() => setAsking('kind')}
        testID="bulk-kind"
      />
      <Chip
        label={SAVE_LABEL}
        icon="download"
        accessibilityLabel={`${SAVE_LABEL} the selected transactions as a spreadsheet`}
        onPress={() => void saveCsv()}
        yours
        testID="bulk-export"
      />
    </ChipRow>
  );

  return (
    <View style={styles.bar(foot && !wide)} testID="bulk-bar">
      {note ? (
        <Text variant="caption" tone="muted" style={styles.note} testID="bulk-note">
          {note}
        </Text>
      ) : null}
      <View style={styles.line(wide)}>
        {summary}
        <View style={styles.actions(wide)}>{actions}</View>
      </View>
      {categoryOpened ? (
        <CategoryPicker
          visible={asking === 'category'}
          onClose={() => setAsking(null)}
          title={`Category for ${transactions.length}`}
          onPick={(c) => apply({ type: 'category', categoryId: c.id })}
        />
      ) : null}
      {tagsOpened ? (
        <BulkTagsSheet
          visible={asking === 'tags'}
          transactions={transactions.map((t) => ownPart(t, lookups) ?? t)}
          onClose={() => setAsking(null)}
          onSave={(change) => apply({ type: 'tags', ...change })}
        />
      ) : null}
      {kindOpened ? (
        <BottomSheet
          visible={asking === 'kind'}
          onClose={() => setAsking(null)}
          title={`Kind for ${transactions.length}`}
          testID="bulk-kind-sheet"
        >
          <SheetRows>
            {KIND_OPTIONS.map((k) => (
              <ListRow
                key={k.kind}
                title={k.label}
                subtitle={KIND_NOTE[k.kind]}
                onPress={() => apply({ type: 'kind', kind: k.kind })}
                testID={`bulk-kind-${k.kind}`}
              />
            ))}
          </SheetRows>
        </BottomSheet>
      ) : null}
    </View>
  );
}

const KIND_NOTE: Record<TransactionKind, string> = {
  regular: 'Counts as spending or income',
  transfer: 'Not spending and not income',
  card_payment: 'Paying off a card, whose purchases already count',
  loan_payment: 'What you pay back of a loan',
  investment_contribution: 'Money put into a brokerage or retirement account',
};

const styles = StyleSheet.create((theme, rt) => ({
  bar: (foot: boolean) => ({
    backgroundColor: theme.colors.surfaceRaised,
    borderTopWidth: theme.size.hairline,
    borderColor: theme.colors.border,
    paddingVertical: theme.space.sm,
    gap: theme.space.sm,
    paddingBottom: foot ? rt.insets.bottom + theme.space.sm : theme.space.sm,
  }),
  note: { paddingHorizontal: theme.space.lg },
  line: (wide: boolean) => ({
    flexDirection: wide ? 'row' : 'column',
    alignItems: wide ? 'center' : 'stretch',
    gap: theme.space.sm,
  }),
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingLeft: theme.space.sm,
    paddingRight: theme.space.lg,
  },
  push: { flex: 1 },
  actions: (wide: boolean) => ({ flex: wide ? 1 : undefined, minWidth: 0 }),
}));
