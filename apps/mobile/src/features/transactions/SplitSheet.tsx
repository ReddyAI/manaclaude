import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { formatMoney, peopleIn, type Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { SegmentedControl, TextField } from '../../design/components/Controls';
import { Avatar, IconBadge } from '../../design/components/Decor';
import { Icon } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { PressableScale } from '../../design/components/PressableScale';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useFinanceSelector } from '../../data/store';
import { othersCategoryId } from '../sharing/sharing';
import { newId, splitTransaction } from './actions';
import { CategoryPicker } from './CategoryPicker';
import { NOTES_MAX } from './edit';
import {
  PARTS_MAX,
  resolveHandSplit,
  switchSplitBy,
  type HandPart,
  type SplitBy,
} from './handSplit';

const blank = (categoryId: string | null = null): HandPart => ({
  id: newId('part'),
  categoryId,
  text: '',
  note: '',
});

/**
 * Splits one transaction into parts, each with its own category. Parts left
 * empty share what is left evenly, so it opens as two halves and one typed
 * amount is often all it takes. A part can also be someone else's, which goes
 * on their account.
 */
export function SplitSheet({
  txn,
  visible,
  onClose,
}: {
  txn: Transaction;
  visible: boolean;
  onClose: () => void;
}) {
  const categories = useFinanceSelector((d) => d.categories);
  const people = useFinanceSelector((d) => peopleIn(d.tags));
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState<SplitBy>('amount');
  const [parts, setParts] = useState<HandPart[]>([]);
  const [noted, setNoted] = useState<readonly string[]>([]);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setBy('amount');
      setParts([blank(txn.categoryId), blank()]);
      setNoted([]);
      setPickFor(null);
      setError(null);
    }
  }

  const split = useMemo(
    () =>
      resolveHandSplit(txn, parts, by, {
        nameOf: (id) => people.find((p) => p.id === id)?.name ?? 'Someone',
        othersCategoryId: othersCategoryId(categories),
      }),
    [txn, parts, by, people, categories],
  );
  const change = (id: string, patch: Partial<HandPart>) => {
    setError(null);
    setParts(parts.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };
  const confirm = () => {
    if (!split.lines) return;
    const problem = splitTransaction(txn.id, split.lines);
    if (problem) {
      haptic('reject');
      setError(problem);
      return;
    }
    haptic('confirm');
    onClose();
  };
  const problem = error ?? split.problem;
  const typed = parts.some((p) => p.text.trim() !== '');

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={onClose}
        title={`Split ${formatMoney(Math.abs(txn.amount), txn.currency)}`}
        footer={
          <SheetActions
            note={
              problem ? (
                <Text variant="caption" tone="danger" testID="hand-split-problem">
                  {problem}
                </Text>
              ) : null
            }
          >
            <Button
              label={`Split into ${parts.length}`}
              icon="split"
              disabled={!split.lines}
              onPress={confirm}
              fullWidth
              testID="hand-split-confirm"
            />
          </SheetActions>
        }
        testID="hand-split-sheet"
      >
        <VStack gap="lg">
          <SegmentedControl
            accessibilityLabel="Split by"
            value={by}
            onChange={(to) => {
              setParts(switchSplitBy(txn, parts, to));
              setBy(to);
              setError(null);
            }}
            options={[
              { value: 'amount', label: 'Amounts' },
              { value: 'percent', label: 'Percent' },
            ]}
          />
          {parts.map((part, i) => {
            const category = part.categoryId ? byId.get(part.categoryId) : undefined;
            const person = people.find((p) => p.id === part.person);
            const picked = person?.name ?? category?.name;
            const size = split.sizes[i] ?? null;
            const empty = part.text.trim() === '';
            const shown = size === null ? null : formatMoney(size, txn.currency);
            return (
              <VStack key={part.id} gap="xs" testID={`hand-part-${i + 1}`}>
                <HStack gap="sm">
                  <View style={styles.category}>
                    <PressableScale
                      onPress={() => setPickFor(part.id)}
                      pressHaptic="tap"
                      accessibilityLabel={`Part ${i + 1}: ${picked ?? 'pick a category'}`}
                      testID={`hand-part-${i + 1}-category`}
                    >
                      <View style={styles.pick}>
                        {person ? (
                          <Avatar label={person.name} color={person.color} size="sm" />
                        ) : (
                          <IconBadge
                            icon={category?.icon ?? 'circle'}
                            color={category?.color ?? 'c12'}
                            size="sm"
                          />
                        )}
                        <Text
                          variant="bodyStrong"
                          tone={picked ? 'default' : 'accent'}
                          numberOfLines={1}
                          style={styles.name}
                        >
                          {picked ?? 'Pick a category'}
                        </Text>
                        <Icon name="chevron-down" size="sm" tone="faint" />
                      </View>
                    </PressableScale>
                  </View>
                  <View style={styles.size}>
                    <TextField
                      value={part.text}
                      onChangeText={(text) => change(part.id, { text })}
                      keyboardType="decimal-pad"
                      placeholder={
                        by === 'amount'
                          ? (shown ?? 'Amount')
                          : size === null
                            ? 'Percent'
                            : `${Math.round((size / Math.abs(txn.amount)) * 100)}%`
                      }
                      accessibilityLabel={
                        by === 'amount' ? `Amount of part ${i + 1}` : `Percent of part ${i + 1}`
                      }
                      testID={`hand-part-${i + 1}-size`}
                    />
                  </View>
                  {parts.length > 2 ? (
                    <IconButton
                      icon="x"
                      size="sm"
                      accessibilityLabel={`Take out part ${i + 1}`}
                      onPress={() => setParts(parts.filter((p) => p.id !== part.id))}
                      testID={`hand-part-${i + 1}-remove`}
                    />
                  ) : null}
                </HStack>
                {noted.includes(part.id) ? (
                  <TextField
                    value={part.note}
                    onChangeText={(note) => change(part.id, { note })}
                    placeholder="Note"
                    accessibilityLabel={`Note for part ${i + 1}`}
                    maxLength={NOTES_MAX}
                    autoFocus
                    testID={`hand-part-${i + 1}-note`}
                  />
                ) : null}
                <HStack gap="md" justify="space-between">
                  {noted.includes(part.id) ? (
                    <View />
                  ) : (
                    <Text
                      variant="caption"
                      tone="accent"
                      onPress={() => setNoted([...noted, part.id])}
                      accessibilityRole="button"
                      accessibilityLabel={`Add a note to part ${i + 1}`}
                    >
                      Add a note
                    </Text>
                  )}
                  {shown && (by === 'percent' || (empty && typed)) ? (
                    <Text variant="caption" tone="muted" numeric testID={`hand-part-${i + 1}-gets`}>
                      {by === 'amount' ? 'The rest' : shown}
                    </Text>
                  ) : null}
                </HStack>
              </VStack>
            );
          })}
          {parts.length < PARTS_MAX ? (
            <HStack>
              <Button
                label="Add a part"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setParts([...parts, blank()])}
                testID="hand-split-add"
              />
            </HStack>
          ) : null}
        </VStack>
      </BottomSheet>
      <CategoryPicker
        visible={visible && pickFor !== null}
        onClose={() => setPickFor(null)}
        selectedId={(() => {
          const part = parts.find((p) => p.id === pickFor);
          return part?.person ?? part?.categoryId;
        })()}
        onPick={(c) => {
          if (pickFor) change(pickFor, { categoryId: c.id, person: null });
          setPickFor(null);
        }}
        people={people}
        onPickPerson={(p) => {
          if (pickFor) change(pickFor, { categoryId: null, person: p.id });
          setPickFor(null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  category: { flex: 3, minWidth: 0 },
  size: { flex: 2, minWidth: 0 },
  pick: {
    minHeight: theme.size.inputHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.fill,
  },
  name: { flex: 1 },
}));
