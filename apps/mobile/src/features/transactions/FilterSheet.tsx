import { useDeferredValue, useMemo, useState } from 'react';
import {
  FILTER_FLAGS,
  FILTER_PERIODS,
  isPersonTag,
  parseMoneyInput,
  type CurrencyCode,
  type TransactionFilter,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { View } from 'react-native';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { ChipSet, Form, FormGroup } from '../../design/components/Form';
import { HStack } from '../../design/components/Layout';
import { PickManySheet, type PickItem } from '../../design/components/PickManySheet';
import { SheetActions, SheetRows } from '../../design/components/SheetActions';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { DetailRow } from './DetailRow';
import { isListed } from './display';
import { amountText, KIND_OPTIONS } from './edit';
import { findTransactions, FLAG_LABEL, isFiltering, noFilter, PERIOD_LABEL } from './filters';
import { usePickItems } from './pickItems';

type Picking = 'categoryIds' | 'accountIds' | 'tagIds' | 'people';

/** The typed end of an amount range; null while it is open. */
const typedAmount = (text: string, currency: CurrencyCode) =>
  text.trim() === '' ? null : parseMoneyInput(text, currency);

/** Something is typed, and it is no amount. */
function isWrong(text: string, currency: CurrencyCode): boolean {
  const value = typedAmount(text, currency);
  return text.trim() !== '' && (value === null || value < 0);
}

/** Names of what is picked, for the row: "Groceries, Dining out" or "5 categories". */
function pickedText(ids: readonly string[], items: readonly PickItem[], noun: string) {
  if (ids.length === 0) return null;
  const names = ids.map((id) => items.find((i) => i.id === id)?.title ?? 'No longer there');
  return names.length <= 2 ? names.join(', ') : `${names.length} ${noun}`;
}

/**
 * Every way to narrow the Transactions list. The button at the foot counts
 * what is found while you choose, and nothing changes behind the sheet until
 * you tap it. What is typed in the search box stays and counts too.
 */
export function FilterSheet({
  visible,
  filter,
  onApply,
  onClose,
}: {
  visible: boolean;
  filter: TransactionFilter;
  onApply: (filter: TransactionFilter) => void;
  onClose: () => void;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const items = usePickItems();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filter);
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  /** Dates of its own instead of a stretch with a name. */
  const [ownDates, setOwnDates] = useState(false);
  const [picking, setPicking] = useState<Picking | null>(null);
  const pickOpened = useOpened(picking !== null);
  const [lastPicking, setLastPicking] = useState<Picking>('categoryIds');
  if (picking && picking !== lastPicking) setLastPicking(picking);

  // It opens with the filter as it is now.
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(filter);
      setMin(filter.min === null ? '' : amountText(filter.min, filter.currency));
      setMax(filter.max === null ? '' : amountText(filter.max, filter.currency));
      setOwnDates(filter.from !== null || filter.to !== null);
      setPicking(null);
    }
  }

  const set = (patch: Partial<TransactionFilter>) => setDraft({ ...draft, ...patch });
  const wrongMin = isWrong(min, draft.currency);
  const wrongMax = isWrong(max, draft.currency);
  const next: TransactionFilter = useMemo(
    () => ({
      ...draft,
      min: wrongMin ? null : typedAmount(min, draft.currency),
      max: wrongMax ? null : typedAmount(max, draft.currency),
    }),
    [draft, min, max, wrongMin, wrongMax],
  );
  // Counting a long history waits for the taps, not the other way round.
  const counted = useDeferredValue(next);
  const count = useMemo(
    () =>
      open
        ? findTransactions(data, lookups, counted, today).rows.filter((t) => isListed(t, lookups))
            .length
        : 0,
    [open, data, lookups, counted, today],
  );
  const toggle = <T extends string>(list: readonly T[], value: T): T[] =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const pickers: Record<Picking, { title: string; items: PickItem[]; noun: string }> = {
    categoryIds: { title: 'Categories', items: items.categories, noun: 'categories' },
    accountIds: { title: 'Accounts', items: items.accounts, noun: 'accounts' },
    tagIds: { title: 'Tags', items: items.tags, noun: 'tags' },
    people: { title: 'Shared with', items: items.people, noun: 'people' },
  };
  const shown = pickers[picking ?? lastPicking];
  // People are tags of their own kind, so both are in the same part of the filter.
  const picked = (key: Picking) =>
    key === 'people'
      ? draft.tagIds.filter(isPersonTag)
      : key === 'tagIds'
        ? draft.tagIds.filter((id) => !isPersonTag(id))
        : draft[key];
  const pick = (key: Picking, ids: string[]) =>
    set(
      key === 'people'
        ? { tagIds: [...picked('tagIds'), ...ids] }
        : key === 'tagIds'
          ? { tagIds: [...ids, ...picked('people')] }
          : { [key]: ids },
    );
  const row = (key: Picking) => (
    <DetailRow
      label={pickers[key].title}
      value={pickedText(picked(key), pickers[key].items, pickers[key].noun)}
      empty="Any"
      onPress={() => setPicking(key)}
      testID={`filter-${key}`}
    />
  );

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={onClose}
        title="Filter"
        placement="drawer"
        footer={
          <SheetActions
            aside={
              isFiltering({ ...next, text: '' }) || min || max ? (
                <Button
                  label="Clear"
                  variant="secondary"
                  onPress={() => {
                    haptic('tap');
                    setDraft({ ...noFilter(draft.currency), text: draft.text });
                    setMin('');
                    setMax('');
                    setOwnDates(false);
                  }}
                  testID="filter-clear"
                />
              ) : null
            }
          >
            <Button
              label={
                count === 0
                  ? 'Nothing matches'
                  : `Show ${count === 1 ? '1 transaction' : `${count} transactions`}`
              }
              disabled={wrongMin || wrongMax}
              onPress={() => {
                haptic('selection');
                onApply(next);
                onClose();
              }}
              fullWidth
              testID="filter-apply"
            />
          </SheetActions>
        }
        testID="filter-sheet"
      >
        <Form>
          <FormGroup label="When">
            <ChipSet>
              <Chip
                label="Any time"
                selected={!ownDates && draft.period === null}
                onPress={() => {
                  setOwnDates(false);
                  set({ period: null, from: null, to: null });
                }}
              />
              {FILTER_PERIODS.map((p) => (
                <Chip
                  key={p}
                  label={PERIOD_LABEL[p]}
                  selected={draft.period === p}
                  onPress={() => {
                    setOwnDates(false);
                    set({ period: p, from: null, to: null });
                  }}
                  testID={`filter-period-${p}`}
                />
              ))}
              <Chip
                label="Pick dates"
                icon="calendar"
                selected={ownDates}
                onPress={() => {
                  setOwnDates(true);
                  set({ period: null });
                }}
                testID="filter-dates"
              />
            </ChipSet>
            {ownDates ? (
              <HStack gap="sm" align="flex-start">
                <View style={styles.half}>
                  <DateField
                    label="From"
                    optional
                    none="The start"
                    value={draft.from ?? ''}
                    onChange={(d) =>
                      // Turned round instead of finding nothing.
                      set(
                        d && draft.to && d > draft.to
                          ? { from: draft.to, to: d }
                          : { from: d || null },
                      )
                    }
                    testID="filter-from"
                  />
                </View>
                <View style={styles.half}>
                  <DateField
                    label="Until"
                    optional
                    none="Today"
                    value={draft.to ?? ''}
                    onChange={(d) =>
                      set(
                        d && draft.from && d < draft.from
                          ? { from: d, to: draft.from }
                          : { to: d || null },
                      )
                    }
                    testID="filter-to"
                  />
                </View>
              </HStack>
            ) : null}
          </FormGroup>

          <SegmentedControl
            accessibilityLabel="Money out or in"
            value={draft.direction ?? 'any'}
            onChange={(d) => set({ direction: d === 'any' ? null : d })}
            options={[
              { value: 'any', label: 'All' },
              { value: 'out', label: 'Money out' },
              { value: 'in', label: 'Money in' },
            ]}
          />

          <SheetRows>
            {row('categoryIds')}
            {row('accountIds')}
            {items.tags.length > 0 ? row('tagIds') : null}
            {items.people.length > 0 ? row('people') : null}
          </SheetRows>

          <HStack gap="sm" align="flex-start">
            <View style={styles.half}>
              <TextField
                label={`At least (${draft.currency})`}
                value={min}
                onChangeText={setMin}
                keyboardType="decimal-pad"
                placeholder="Any"
                error={wrongMin ? 'Type an amount, such as 25.' : undefined}
                testID="filter-min"
              />
            </View>
            <View style={styles.half}>
              <TextField
                label={`At most (${draft.currency})`}
                value={max}
                onChangeText={setMax}
                keyboardType="decimal-pad"
                placeholder="Any"
                error={wrongMax ? 'Type an amount, such as 100.' : undefined}
                testID="filter-max"
              />
            </View>
          </HStack>

          <FormGroup label="Only">
            <ChipSet>
              {FILTER_FLAGS.map((flag) => (
                <Chip
                  key={flag}
                  label={FLAG_LABEL[flag]}
                  selected={draft.flags.includes(flag)}
                  onPress={() => set({ flags: toggle(draft.flags, flag) })}
                  testID={`filter-flag-${flag}`}
                />
              ))}
            </ChipSet>
          </FormGroup>

          <FormGroup label="Kind">
            <ChipSet>
              {KIND_OPTIONS.map((k) => (
                <Chip
                  key={k.kind}
                  label={k.label}
                  selected={draft.kinds.includes(k.kind)}
                  onPress={() => set({ kinds: toggle(draft.kinds, k.kind) })}
                  testID={`filter-kind-${k.kind}`}
                />
              ))}
            </ChipSet>
          </FormGroup>
        </Form>
      </BottomSheet>
      {pickOpened ? (
        <PickManySheet
          visible={visible && picking !== null}
          onClose={() => setPicking(null)}
          title={shown.title}
          items={shown.items}
          noun={shown.noun}
          selected={picked(picking ?? lastPicking)}
          onChange={(ids) => pick(picking ?? lastPicking, ids)}
          testID="filter-pick"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create(() => ({ half: { flex: 1, minWidth: 0 } }));
