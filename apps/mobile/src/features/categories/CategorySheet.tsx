import type { Category } from '@manaclaude/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, Switch, TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText, isSuperseded } from '../../data/backend/client';
import { changeCategory, mergeInto } from './actions';
import { CATEGORY_NAME_MAX, nameProblem } from './categories';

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

/**
 * Rename, leave out of budgets, archive (PATCH /v1/categories/:id), and merge
 * into another category of the same kind (POST /v1/categories/:id/merge; a
 * second tap confirms).
 */
export function CategorySheet({
  category,
  categories,
  onClose,
  onMerged,
}: {
  category: Category | null;
  categories: readonly Category[];
  onClose: () => void;
  /** After a merge, with what it did. */
  onMerged?: (text: string) => void;
}) {
  // The sheet keeps showing the last category while it slides away.
  const [shown, setShown] = useState<Category | null>(category);
  const [name, setName] = useState(category?.name ?? '');
  const [busy, setBusy] = useState<'name' | 'budget' | 'archive' | 'merge' | null>(null);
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
    }
    setShown(category);
  }

  const c = category ?? shown;
  const run = async (
    kind: 'name' | 'budget' | 'archive' | 'merge',
    work: () => Promise<unknown>,
  ) => {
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
