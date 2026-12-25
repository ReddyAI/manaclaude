import { useMemo, useState } from 'react';
import {
  formatMoney,
  formatShortDate,
  type SavedView,
  type Transaction,
  type TransactionFilter,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { SheetActions, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { SAVE_LABEL } from '../export/saveFile';
import { DetailRow } from './DetailRow';
import { exportTransactions } from './exportTransactions';
import { summarizeView } from './viewSummary';
import { addView, changeView, removeView, VIEW_NAME_MAX, viewNameProblem } from './views';

/**
 * What a filtered list adds up to, and what can be done with all of it: keep
 * the filter as a view, select every row, or take it out as a spreadsheet.
 */
export function ViewSheet({
  visible,
  onClose,
  filter,
  view,
  from,
  suggested,
  counted,
  rows,
  onOpen,
  onSelectAll,
}: {
  visible: boolean;
  onClose: () => void;
  filter: TransactionFilter;
  /** The saved view this filter is; undefined when it isn't one. */
  view?: SavedView;
  /** The view it started from, when it has been changed since. */
  from?: SavedView;
  /** A name for it, made from its parts. */
  suggested: string;
  /** What the totals are made of (see findTransactions). */
  counted: readonly Transaction[];
  /** How many rows the list shows. */
  rows: number;
  onOpen: (txn: Transaction) => void;
  onSelectAll: () => void;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const { reportCurrency } = useMoneyDisplay();
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setNaming(false);
      setProblem(null);
    }
  }
  const s = useMemo(
    () => (open ? summarizeView(counted, data, lookups.treatment, reportCurrency) : null),
    [open, counted, data, lookups, reportCurrency],
  );
  const money = (n: number) => formatMoney(n, reportCurrency);

  const save = () => {
    const wrong = viewNameProblem(name, view?.id);
    if (wrong) {
      haptic('reject');
      setProblem(wrong);
      return;
    }
    haptic('confirm');
    if (view) changeView(view.id, { name });
    else addView(name, filter);
    onClose();
  };
  const startNaming = () => {
    setName(view?.name ?? suggested);
    setNaming(true);
  };
  const saveCsv = async () => {
    setProblem(await exportTransactions(counted, view?.name ?? suggested, reportCurrency));
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={naming ? (view ? 'Rename the view' : 'Save as a view') : (view?.name ?? 'This list')}
      footer={
        naming ? (
          <SheetActions>
            <Button label="Save" onPress={save} fullWidth testID="view-save" />
          </SheetActions>
        ) : view ? null : (
          <SheetActions
            aside={
              from ? (
                <Button
                  label={`Update "${from.name}"`}
                  variant="secondary"
                  onPress={() => {
                    haptic('confirm');
                    changeView(from.id, { filter });
                    onClose();
                  }}
                  testID="view-update"
                />
              ) : null
            }
          >
            <Button
              label="Save as a view"
              icon="bookmark"
              onPress={startNaming}
              fullWidth
              testID="view-name"
            />
          </SheetActions>
        )
      }
      testID="view-sheet"
    >
      {naming ? (
        <VStack gap="sm">
          <TextField
            label="Name"
            value={name}
            onChangeText={(text) => {
              setName(text);
              setProblem(null);
            }}
            maxLength={VIEW_NAME_MAX}
            error={problem ?? undefined}
            onSubmitEditing={save}
            autoFocus
            testID="view-name-field"
          />
          <Text variant="caption" tone="muted">
            {
              'It stays above the list, one tap away. A stretch such as "This month" moves with the calendar.'
            }
          </Text>
        </VStack>
      ) : s ? (
        <VStack gap="lg">
          <SheetRows>
            {s.out > 0 ? (
              <DetailRow label="Money out" value={money(s.out)} testID="view-out" />
            ) : null}
            {s.in > 0 ? <DetailRow label="Money in" value={money(s.in)} testID="view-in" /> : null}
            {s.out > 0 && s.in > 0 ? (
              <DetailRow label="In less out" value={money(s.net)} testID="view-net" />
            ) : null}
            {s.spending !== s.out && (s.spending !== 0 || s.out > 0) ? (
              <DetailRow
                label="Counted as spending"
                value={money(s.spending)}
                testID="view-spending"
              />
            ) : null}
            {s.income !== s.in && (s.income !== 0 || s.in > 0) ? (
              <DetailRow label="Counted as income" value={money(s.income)} testID="view-income" />
            ) : null}
            {s.count > 1 ? <DetailRow label="Average" value={money(s.average)} /> : null}
            {s.largest && s.count > 1 ? (
              <DetailRow
                label="Largest"
                value={`${s.largest.name}, ${formatMoney(Math.abs(s.largest.amount), s.largest.currency)}`}
                onPress={() => {
                  const largest = s.largest;
                  onClose();
                  if (largest) onOpen(largest);
                }}
                action="Open"
                testID="view-largest"
              />
            ) : null}
            {s.first && s.last ? (
              <DetailRow
                label={s.first === s.last ? 'Date' : 'Dates'}
                value={
                  s.first === s.last
                    ? formatShortDate(s.first, today)
                    : `${formatShortDate(s.first, today)} to ${formatShortDate(s.last, today)}`
                }
              />
            ) : null}
          </SheetRows>
          {s.missingRate > 0 ? (
            <Text variant="caption" tone="pending">
              {s.missingRate === 1
                ? `1 transaction is left out: there is no exchange rate to ${reportCurrency} for it.`
                : `${s.missingRate} transactions are left out: there is no exchange rate to ${reportCurrency} for them.`}
            </Text>
          ) : null}
          {problem ? (
            <Text variant="caption" tone="danger" testID="view-problem">
              {problem}
            </Text>
          ) : null}
          <HStack gap="sm" wrap>
            <Button
              label={rows === 1 ? 'Select it' : `Select all ${rows}`}
              icon="check"
              variant="secondary"
              size="sm"
              onPress={() => {
                onClose();
                onSelectAll();
              }}
              testID="view-select-all"
            />
            <Button
              label={`${SAVE_LABEL} as a spreadsheet`}
              icon="download"
              variant="secondary"
              size="sm"
              onPress={() => void saveCsv()}
              yours
              testID="view-export"
            />
            {view ? (
              <>
                <Button
                  label="Rename"
                  icon="pencil"
                  variant="secondary"
                  size="sm"
                  onPress={startNaming}
                  testID="view-rename"
                />
                <Button
                  label="Delete the view"
                  variant="danger"
                  size="sm"
                  onPress={() => {
                    haptic('confirm');
                    removeView(view.id);
                    onClose();
                  }}
                  testID="view-delete"
                />
              </>
            ) : null}
          </HStack>
        </VStack>
      ) : null}
    </BottomSheet>
  );
}
