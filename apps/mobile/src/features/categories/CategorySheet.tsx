import type {
  Category,
  CategoryGroup,
  CategoryIcon,
  CategoryPatchRequest,
  ColorSlot,
} from '@manaclaude/shared';
import { useState } from 'react';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { Icon } from '../../design/components/Icon';
import { Divider } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { SheetActions, SheetConfirm, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { errorText, isSuperseded } from '../../data/backend/client';
import { CategoryPicker } from '../transactions/CategoryPicker';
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

interface Draft {
  name: string;
  color: ColorSlot;
  icon: CategoryIcon;
  groupId: string;
  excludeFromBudget: boolean;
}

const draftFrom = (c: Category): Draft => ({
  name: c.name,
  color: c.color,
  icon: c.icon,
  groupId: c.groupId,
  excludeFromBudget: c.excludeFromBudget,
});

/**
 * Change a category's name, colour, icon and group, or leave it out of
 * budgets: one Save sends what changed in one PATCH /v1/categories/:id. Below
 * that, archive it (the same PATCH), merge it into another category of its
 * kind (POST /v1/categories/:id/merge) or delete one nothing uses (DELETE
 * /v1/categories/:id). Merging and deleting ask once more.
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
  const [shown, setShown] = useState<Category | null>(category);
  const [draft, setDraft] = useState<Draft | null>(category ? draftFrom(category) : null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const pickOpened = useOpened(picking);
  const [ask, setAsk] = useState<{ kind: 'delete' } | { kind: 'merge'; into: Category } | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  // A fresh form for each category, and again each time it is opened.
  if (category !== shown) {
    if (category && category.id !== shown?.id) {
      setDraft(draftFrom(category));
      setAsk(null);
      setProblem(null);
      setPicking(false);
    }
    setShown(category);
  }

  const run = (work: () => Promise<unknown>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    void work()
      .then(() => {
        haptic('confirm');
        onClose();
        after?.();
      })
      .catch((e: unknown) => {
        if (!isSuperseded(e)) setProblem(errorText(e));
      })
      .finally(() => {
        setBusy(false);
        setAsk(null);
      });
  };

  const c = category;
  const d = draft;
  const set = (patch: Partial<Draft>) => setDraft((x) => (x ? { ...x, ...patch } : x));
  const group = groups.find((g) => g.id === d?.groupId) ?? null;
  const nameError = c && d ? nameProblem(d.name, categories, d.groupId, c.id) : null;
  // Only what changed, so nothing else is sent.
  const patch: CategoryPatchRequest = {};
  if (c && d) {
    if (d.name.trim() !== c.name) patch.name = d.name.trim();
    if (d.color !== c.color) patch.color = d.color;
    if (d.icon !== c.icon) patch.icon = d.icon;
    if (d.groupId !== c.groupId) patch.groupId = d.groupId;
    if (group && d.groupId !== c.groupId && group.kind !== c.kind) patch.kind = group.kind;
    if (d.excludeFromBudget !== c.excludeFromBudget) patch.excludeFromBudget = d.excludeFromBudget;
  }
  const changed = Object.keys(patch).length > 0;
  const mergeTargets = c
    ? categories.filter((x) => x.id !== c.id && !x.archived && x.kind === c.kind)
    : [];
  const orderedGroups = [...groups].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name),
  );

  const footer = !c ? null : ask?.kind === 'delete' ? (
    <SheetConfirm
      question={`Delete "${c.name}" for good? It works only while nothing uses the category.`}
      label="Delete"
      loading={busy}
      onConfirm={() => run(() => removeCategory(c.id))}
      onKeep={() => setAsk(null)}
      testID="category-delete-confirm"
      questionTestID="category-delete-ask"
    />
  ) : ask?.kind === 'merge' ? (
    <SheetConfirm
      question={`Merge "${c.name}" into "${ask.into.name}"? Its transactions, budgets, rules and bills move there, then "${c.name}" is deleted. A month with a budget in both is added up. This can't be undone.`}
      label="Merge"
      keepLabel="Keep both"
      loading={busy}
      onConfirm={() => {
        const into = ask.into;
        let text = '';
        run(
          async () => {
            text = mergedText(c.name, into.name, await mergeInto(c.id, into.id));
          },
          () => onMerged?.(text),
        );
      }}
      onKeep={() => setAsk(null)}
      testID="category-merge-confirm"
      questionTestID="category-merge-ask"
    />
  ) : (
    <SheetActions
      note={
        problem ? (
          <Text variant="caption" tone="danger" testID="category-sheet-problem">
            {problem}
          </Text>
        ) : null
      }
    >
      <Button
        label="Save"
        disabled={!changed || nameError !== null}
        loading={busy}
        onPress={() => run(() => changeCategory(c.id, patch))}
        fullWidth
        testID="category-save"
      />
    </SheetActions>
  );

  return (
    <>
      <BottomSheet
        visible={c !== null}
        onClose={onClose}
        title={c?.name ?? ''}
        footer={footer}
        testID="category-sheet"
      >
        {c && d ? (
          <Form>
            <TextField
              label="Name"
              value={d.name}
              onChangeText={(name) => set({ name })}
              maxLength={CATEGORY_NAME_MAX + 20}
              error={changed && nameError ? nameError : undefined}
              testID="category-name"
            />
            {orderedGroups.length > 1 ? (
              <FormGroup
                label="Group"
                note={
                  patch.kind
                    ? `That group is for ${KIND_LABEL[patch.kind].toLowerCase()}, so the category changes kind too. Your backend allows that only for a category no transaction, budget or rule uses yet.`
                    : null
                }
                noteTestID="category-edit-kind"
              >
                <ChipSet>
                  {orderedGroups.map((g) => (
                    <Chip
                      key={g.id}
                      label={g.name}
                      selected={d.groupId === g.id}
                      onPress={() => set({ groupId: g.id })}
                      testID={`category-edit-group-${g.id}`}
                    />
                  ))}
                </ChipSet>
              </FormGroup>
            ) : null}
            <LookPicker
              color={d.color}
              icon={d.icon}
              onColor={(color) => set({ color })}
              onIcon={(icon) => set({ icon })}
              testPrefix="category-edit"
            />
            <SwitchRow
              title="Leave out of budgets"
              note="Still counted in spending and reports, with no budget line."
              value={d.excludeFromBudget}
              onValueChange={(excludeFromBudget) => set({ excludeFromBudget })}
              testID="category-budget"
            />
            <Divider />
            <SheetRows>
              <ListRow
                title="Archive"
                subtitle="Stays on its transactions and in reports, and stops being offered. You can bring it back."
                subtitleLines={2}
                leading={<Icon name="archive" size="md" tone="muted" />}
                onPress={() => run(() => changeCategory(c.id, { archived: true }))}
                testID="category-archive"
              />
              {mergeTargets.length > 0 ? (
                <ListRow
                  title="Merge into another category"
                  subtitle="Everything in it moves to the one you pick."
                  leading={<Icon name="merge" size="md" tone="muted" />}
                  onPress={() => setPicking(true)}
                  showChevron
                  testID="category-merge"
                />
              ) : null}
              <ListRow
                title="Delete"
                subtitle="Only a category nothing uses yet. Archive or merge the others."
                subtitleLines={2}
                leading={<Icon name="trash" size="md" tone="muted" />}
                onPress={() => setAsk({ kind: 'delete' })}
                testID="category-delete"
              />
            </SheetRows>
          </Form>
        ) : null}
      </BottomSheet>
      {pickOpened ? (
        <CategoryPicker
          visible={picking}
          onClose={() => setPicking(false)}
          title="Merge into"
          categories={mergeTargets}
          onPick={(into) => {
            setPicking(false);
            setAsk({ kind: 'merge', into });
          }}
        />
      ) : null}
    </>
  );
}
