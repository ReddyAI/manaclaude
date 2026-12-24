import type { Category } from '@manaclaude/shared';
import { useEffect, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Banner, IconBadge } from '../../design/components/Decor';
import { HStack } from '../../design/components/Layout';
import { Columns } from '../../design/components/Columns';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useFinanceSelector } from '../../data/store';
import { categoriesStore, changeCategory, moveCategory } from './actions';
import { AddCategorySheet } from './AddCategorySheet';
import { CategorySheet } from './CategorySheet';
import { GroupsSection } from './GroupsSection';
import { TagsSection } from '../tags/TagsSection';
import { sectionCategories, type CategorySection } from './categories';

/**
 * Categories as the Worker has them (GET /v1/categories): the name, archived,
 * left out of budgets and the order (PATCH /v1/categories/:id), new ones in an
 * existing group (POST), and merging one into another of the same kind (POST
 * /v1/categories/:id/merge). Since Codex's #74 also the colour, icon and
 * group, deleting an unused category, one reorder call per move, and the
 * groups themselves. Tags are below, made, renamed, merged or deleted.
 */
export function CategoriesScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { value: categories, loading, error } = categoriesStore.use();
  const groups = useFinanceSelector((d) => d.categoryGroups);
  const { theme } = useUnistyles();
  const [pulling, setPulling] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [merged, setMerged] = useState<string | null>(null);

  // Nothing opened or reported for another backend stays on screen.
  const [shownScope, setShownScope] = useState(config.scope);
  if (shownScope !== config.scope) {
    setShownScope(config.scope);
    setEditing(null);
    setAdding(false);
    setProblem(null);
    setMerged(null);
  }

  useEffect(() => {
    if (ready) void categoriesStore.load();
  }, [ready, config.scope]);

  if (!ready) {
    return (
      <Screen title="Categories" back="/settings" testID="screen-categories">
        <NeedsBackend why="Categories are kept on your backend." />
      </Screen>
    );
  }

  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const { sections, archived } = sectionCategories(categories ?? [], groups);
  const editingCategory = categories?.find((c) => c.id === editing) ?? null;

  const row = (section: CategorySection, c: Category, index: number) => (
    <ListRow
      key={c.id}
      title={c.name}
      subtitle={c.excludeFromBudget ? 'Left out of budgets' : undefined}
      leading={<IconBadge icon={c.icon} color={c.color} size="sm" />}
      onPress={() => setEditing(c.id)}
      accessibilityLabel={`${c.name}, change`}
      testID={`category-row-${c.id}`}
      showChevron={!ordering}
      trailing={
        !ordering ? undefined : (
          <HStack gap="xxs">
            <IconButton
              icon="chevron-up"
              accessibilityLabel={`Move ${c.name} up`}
              disabled={index === 0 || busy !== null}
              onPress={() =>
                void run(c.id, () => moveCategory(categories ?? [], section.groupId, c.id, -1))
              }
              testID={`category-up-${c.id}`}
            />
            <IconButton
              icon="chevron-down"
              accessibilityLabel={`Move ${c.name} down`}
              disabled={index === section.active.length - 1 || busy !== null}
              onPress={() =>
                void run(c.id, () => moveCategory(categories ?? [], section.groupId, c.id, 1))
              }
              testID={`category-down-${c.id}`}
            />
          </HStack>
        )
      }
    />
  );

  return (
    <Screen
      title="Categories"
      back="/settings"
      actions={
        <>
          <IconButton
            icon="refresh-cw"
            accessibilityLabel="Reload categories"
            onPress={() => void categoriesStore.load()}
            testID="categories-reload"
          />
          <IconButton
            icon="plus"
            accessibilityLabel="Add a category"
            onPress={() => setAdding(true)}
            testID="category-add"
          />
        </>
      }
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={theme.colors.accent}
          colors={[theme.colors.accent]}
          onRefresh={() => {
            setPulling(true);
            void categoriesStore.load().finally(() => setPulling(false));
          }}
        />
      }
      testID="screen-categories"
    >
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="categories-error">
            {error}
          </Text>
        </Banner>
      ) : null}
      {problem ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="categories-problem">
            {problem}
          </Text>
        </Banner>
      ) : null}
      {merged ? (
        <Banner tone="accent" icon="check">
          <Text variant="caption" testID="categories-merged">
            {merged}
          </Text>
        </Banner>
      ) : null}
      {categories === null ? (
        loading ? (
          <Text variant="caption" tone="muted" testID="categories-loading">
            Loading...
          </Text>
        ) : null
      ) : (
        <>
          <HStack gap="md" align="flex-start">
            <View style={styles.intro}>
              <Text variant="label" tone="muted">
                {ordering
                  ? 'Use the arrows to move a category in its group, or a whole group.'
                  : 'Tap a category to change it. An archived one stays on its transactions and in reports, and is no longer offered when you pick one.'}
              </Text>
            </View>
            <Button
              label={ordering ? 'Done' : 'Change order'}
              size="sm"
              variant={ordering ? 'primary' : 'secondary'}
              onPress={() => setOrdering(!ordering)}
              testID="categories-order"
            />
          </HStack>
          <Columns
            even
            main={
              <>
                {sections.map((s) => (
                  <Section key={s.groupId} title={s.title} testID={`category-group-${s.groupId}`}>
                    {s.active.length === 0 ? (
                      <Text variant="body" tone="muted" style={styles.empty}>
                        No categories in use.
                      </Text>
                    ) : (
                      s.active.map((c, i) => row(s, c, i))
                    )}
                  </Section>
                ))}
                {archived.length > 0 ? (
                  <Section title="Archived" testID="category-archived">
                    {archived.map((c) => (
                      <ListRow
                        key={c.id}
                        title={c.name}
                        subtitle={sections.find((s) => s.groupId === c.groupId)?.title}
                        leading={<IconBadge icon={c.icon} color={c.color} size="sm" />}
                        dimmed
                        testID={`category-row-${c.id}`}
                        trailing={
                          <Button
                            label="Bring back"
                            size="sm"
                            variant="ghost"
                            loading={busy === c.id}
                            disabled={busy !== null && busy !== c.id}
                            onPress={() =>
                              void run(c.id, () => changeCategory(c.id, { archived: false }))
                            }
                            testID={`category-restore-${c.id}`}
                          />
                        }
                      />
                    ))}
                  </Section>
                ) : null}
              </>
            }
            side={
              <>
                <GroupsSection groups={groups} categories={categories} ordering={ordering} />
                <TagsSection />
              </>
            }
          />
        </>
      )}
      <CategorySheet
        category={editingCategory}
        categories={categories ?? []}
        groups={groups}
        onClose={() => setEditing(null)}
        onMerged={setMerged}
      />
      <AddCategorySheet
        visible={adding}
        sections={sections}
        categories={categories ?? []}
        onClose={() => setAdding(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  intro: { flex: 1 },
  empty: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
}));
