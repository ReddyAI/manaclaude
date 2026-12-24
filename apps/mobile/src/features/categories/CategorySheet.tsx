import type { Category, CategoryGroup, CategoryIcon, ColorSlot } from '@manaclaude/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, Switch, TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText, isSuperseded } from '../../data/backend/client';
import { changeCategory, mergeInto, removeCategory } from './actions';
import { CATEGORY_NAME_MAX, KIND_LABEL, nameProblem } from './categories';
import { LookPicker } from './LookPicker';

/** What a merge did, in one sentence. */
export function mergedText(
  from: string,
  into: string,
  r: { transactions: number; budgets: number; budgetsDropped: number; rules: number },
): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const dropped =
    r.budgetsDropped > 0
      ? ` ${n(r.budgetsDropped, 'budget was', 'budgets were')} dropped: "${into}" had one that month in another currency.`
      : '';
  return `Merged "${from}" into "${into}": ${n(r.transactions, 'transaction', 'transactions')}, ${n(r.budgets, 'budget', 'budgets')} and ${n(r.rules, 'rule', 'rules')} moved.${dropped}`;
}

type Busy = 'name' | 'budget' | 'archive' | 'merge' | 'look' | 'group' | 'delete';

/**
 * Rename, change the colour and icon, move to another group, leave out of
 * budgets, archive (PATCH /v1/categories/:id), merge into another category of
 * the same kind (POST /v1/categories/:id/merge), and delete one nothing uses
 * (DELETE /v1/categories/:id). Merge and delete take a second tap.
 */
export function CategorySheet({
  category,
  categories,
  groups = [],
  onClose,
  onMerged,
}: {
  category: Category | null;
  categories: readonly Category[];
  /** Every group, to move the category to another. */
  groups?: readonly CategoryGroup[];
  onClose: () => void;
  /** After a merge, with what it did. */
  onMerged?: (text: string) => void;
}) {
  // The sheet keeps showing the last category while it slides away.
  const [shown, setShown] = useState<Category | null>(category);
  const [name, setName] = useState(category?.name ?? '');
  const [busy, setBusy] = useState<Busy | null>(null);
  const [color, setColor] = useState<ColorSlot | null>(category?.color ?? null);
  const [icon, setIcon] = useState<CategoryIcon | null>(category?.icon ?? null);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  if (category && category !== shown) {
    if (category.id !== shown?.id) {
      setName(category.name);
      setProblem(null);
      setNotice(null);
      setTarget(null);
      setConfirmMerge(false);
      setColor(category.color);
      setIcon(category.icon);
      setMoveTo(null);
      setConfirmDelete(false);
    }
    setShown(category);
  }

  const c = category ?? shown;
  const run = async (kind: Busy, work: () => Promise<unknown>) => {
    setBusy(kind);
    setProblem(null);
    setNotice(null);
    try {
      await work();
      return true;
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const trimmed = name.trim();
  const mergeTargets = c
    ? categories
        .filter((x) => x.id !== c.id && !x.archived && x.kind === c.kind)
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  const targetName = categories.find((x) => x.id === target)?.name ?? '';
  const merge = () => {
    if (!c || !target || busy) return;
    if (!confirmMerge) {
      setConfirmMerge(true);
      return;
    }
    let text = '';
    void run('merge', async () => {
      const r = await mergeInto(c.id, target);
      text = mergedText(c.name, targetName, r);
    }).then((ok) => {
      setConfirmMerge(false);
      if (ok) {
        onMerged?.(text);
        onClose();
      }
    });
  };
  const nameError = c ? nameProblem(name, categories, c.groupId, c.id) : null;
  const unchanged = c ? trimmed === c.name : true;
  const lookColor = color ?? c?.color ?? 'c1';
  const lookIcon = icon ?? c?.icon ?? 'tag';
  const lookChanged = c ? lookColor !== c.color || lookIcon !== c.icon : false;
  const otherGroups = c
    ? [...groups]
        .filter((g) => g.id !== c.groupId)
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    : [];
  const moveGroup = groups.find((g) => g.id === moveTo) ?? null;
  const move = () => {
    if (!c || !moveGroup || busy) return;
    const clash = nameProblem(c.name, categories, moveGroup.id, c.id);
    if (clash) {
      setProblem(clash);
      return;
    }
    void run('group', () =>
      changeCategory(c.id, {
        groupId: moveGroup.id,
        ...(moveGroup.kind !== c.kind ? { kind: moveGroup.kind } : {}),
      }),
    ).then((ok) => {
      if (ok) {
        setMoveTo(null);
        setNotice(`Moved to "${moveGroup.name}".`);
      }
    });
  };
  const remove = () => {
    if (!c || busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    void run('delete', () => removeCategory(c.id)).then((ok) => {
      setConfirmDelete(false);
      if (ok) onClose();
    });
  };

  return (
    <BottomSheet
      visible={category !== null}
      onClose={onClose}
      title={c?.name ?? 'Category'}
      testID="category-sheet"
    >
      {c ? (
        <VStack gap="lg">
          <VStack gap="sm">
            <TextField
              label="Name"
              value={name}
              onChangeText={setName}
              maxLength={CATEGORY_NAME_MAX + 20}
              error={!unchanged && nameError ? nameError : undefined}
              testID="category-name"
            />
            <Button
              label="Save the name"
              variant="secondary"
              disabled={unchanged || nameError !== null || busy !== null}
              loading={busy === 'name'}
              onPress={() =>
                void run('name', () => changeCategory(c.id, { name: trimmed })).then(
                  (ok) => ok && setNotice('Renamed.'),
                )
              }
              testID="category-save-name"
            />
          </VStack>
          <VStack gap="sm">
            <LookPicker
              color={lookColor}
              icon={lookIcon}
              onColor={setColor}
              onIcon={setIcon}
              testPrefix="category-edit"
            />
            <Button
              label="Save colour and icon"
              variant="secondary"
              disabled={!lookChanged || busy !== null}
              loading={busy === 'look'}
              onPress={() =>
                void run('look', () =>
                  changeCategory(c.id, { color: lookColor, icon: lookIcon }),
                ).then((ok) => ok && setNotice('Colour and icon saved.'))
              }
              testID="category-save-look"
            />
          </VStack>
          {otherGroups.length > 0 ? (
            <VStack gap="sm">
              <Text variant="bodyStrong">Move to another group</Text>
              <View style={styles.chips}>
                {otherGroups.map((g) => (
                  <Chip
                    key={g.id}
                    label={g.name}
                    selected={moveTo === g.id}
                    onPress={() => setMoveTo(moveTo === g.id ? null : g.id)}
                    testID={`category-move-group-${g.id}`}
                  />
                ))}
              </View>
              {moveGroup && moveGroup.kind !== c.kind ? (
                <Text variant="caption" tone="muted" testID="category-move-kind">
                  {`That group is for ${KIND_LABEL[moveGroup.kind].toLowerCase()}, so the category changes kind too. Your backend allows that only for a category no transaction, budget or rule uses yet.`}
                </Text>
              ) : null}
              <Button
                label={moveGroup ? `Move to "${moveGroup.name}"` : 'Pick a group above'}
                variant="secondary"
                disabled={!moveGroup || busy !== null}
                loading={busy === 'group'}
                onPress={move}
                testID="category-move"
              />
            </VStack>
          ) : null}
          <HStack gap="md" align="center" justify="space-between">
            <VStack gap="xxs" flex={1}>
              <Text variant="bodyStrong">Leave out of budgets</Text>
              <Text variant="caption" tone="muted">
                Still counted in spending and reports, with no budget line.
              </Text>
            </VStack>
            <Switch
              value={c.excludeFromBudget}
              disabled={busy !== null}
              onValueChange={(excludeFromBudget) =>
                void run('budget', () => changeCategory(c.id, { excludeFromBudget }))
              }
              accessibilityLabel="Leave out of budgets"
              testID="category-budget"
            />
          </HStack>
          <VStack gap="sm">
            <Text variant="caption" tone="muted">
              Archiving keeps the category on its transactions and in reports, and stops offering it
              when you pick one. You can bring it back later.
            </Text>
            <Button
              label="Archive"
              variant="danger"
              disabled={busy !== null}
              loading={busy === 'archive'}
              onPress={() =>
                void run('archive', () => changeCategory(c.id, { archived: true })).then(
                  (ok) => ok && onClose(),
                )
              }
              testID="category-archive"
            />
          </VStack>
          <VStack gap="sm">
            <Text variant="bodyStrong">Merge into another category</Text>
            <Text variant="caption" tone="muted">
              {`Its transactions, budgets, rules and bills move to the one you pick, then "${c.name}" is deleted. A month with a budget in both is added up.`}
            </Text>
            {mergeTargets.length === 0 ? (
              <Text variant="caption" tone="muted">
                No other category of this kind to merge into.
              </Text>
            ) : (
              <View style={styles.chips}>
                {mergeTargets.map((x) => (
                  <Chip
                    key={x.id}
                    label={x.name}
                    selected={target === x.id}
                    onPress={() => {
                      setTarget(target === x.id ? null : x.id);
                      setConfirmMerge(false);
                    }}
                    testID={`category-merge-target-${x.id}`}
                  />
                ))}
              </View>
            )}
            <Button
              label={
                confirmMerge && target
                  ? `Merge into "${targetName}" for good`
                  : target
                    ? `Merge into "${targetName}"`
                    : 'Pick a category above'
              }
              variant={confirmMerge ? 'danger' : 'secondary'}
              disabled={!target || (busy !== null && busy !== 'merge')}
              loading={busy === 'merge'}
              onPress={merge}
              testID="category-merge"
            />
            {confirmMerge ? (
              <Text variant="caption" tone="muted" testID="category-merge-confirm">
                Tap again to merge. This cannot be undone.
              </Text>
            ) : null}
          </VStack>
          <VStack gap="sm">
            <Text variant="caption" tone="muted">
              Deleting works only for a category nothing uses yet. One with transactions, budgets or
              rules can be archived or merged instead.
            </Text>
            <Button
              label={confirmDelete ? `Delete "${c.name}" for good` : 'Delete'}
              variant={confirmDelete ? 'danger' : 'ghost'}
              disabled={busy !== null && busy !== 'delete'}
              loading={busy === 'delete'}
              onPress={remove}
              testID="category-delete"
            />
          </VStack>
          {notice ? (
            <Text variant="caption" tone="income" testID="category-notice">
              {notice}
            </Text>
          ) : null}
          {problem ? (
            <Text variant="caption" tone="danger" testID="category-sheet-problem">
              {problem}
            </Text>
          ) : null}
        </VStack>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
}));
