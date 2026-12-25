import { Fragment, useMemo, useState } from 'react';
import type { Category, Tag } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { TextField } from '../../design/components/Controls';
import { Avatar, IconBadge } from '../../design/components/Decor';
import { Icon } from '../../design/components/Icon';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { useFinanceSelector } from '../../data/store';
import { sortCategories } from './sortCategories';

/** A list longer than this gets a search field, and headings. */
const SEARCH_FROM = 8;

/**
 * Pick a category from a sheet, under the groups they belong to. Expense
 * categories come first because most transactions are spending; income and
 * transfer categories follow.
 */
export function CategoryPicker({
  visible,
  onClose,
  onPick,
  selectedId,
  title = 'Category',
  kinds,
  categories,
  people = [],
  onPickPerson,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (category: Category) => void;
  selectedId?: string | null;
  title?: string;
  /** Limit the list, for example to expense categories. */
  kinds?: readonly Category['kind'][];
  /** The list to pick from, in place of every category in the app's data. */
  categories?: readonly Category[];
  /** Where a part can be someone else's: who, listed first. */
  people?: readonly Tag[];
  onPickPerson?: (person: Tag) => void;
}) {
  const stored = useFinanceSelector((d) => d.categories);
  const groups = useFinanceSelector((d) => d.categoryGroups);
  const all = categories ?? stored;
  const [query, setQuery] = useState('');
  // Each time it opens it starts with the whole list.
  const [open, setOpen] = useState(visible);
  if (visible !== open) {
    setOpen(visible);
    if (visible) setQuery('');
  }
  const { sorted, headings } = useMemo(() => {
    const groupOf = new Map(groups.map((g) => [g.id, g]));
    const list = sortCategories(
      all.filter((c) => !c.archived && (!kinds || kinds.includes(c.kind))),
      groups,
    );
    // The group's name above its first category.
    const first = new Map<string, string>();
    list.forEach((c, i) => {
      const name = groupOf.get(c.groupId)?.name;
      if (name && list[i - 1]?.groupId !== c.groupId) first.set(c.id, name);
    });
    return { sorted: list, headings: first };
  }, [all, groups, kinds]);
  const asked = query.trim().toLowerCase();
  const found = asked ? sorted.filter((c) => c.name.toLowerCase().includes(asked)) : sorted;
  const who = asked ? people.filter((p) => p.name.toLowerCase().includes(asked)) : people;

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} testID="category-picker">
      <VStack gap="sm">
        {sorted.length > SEARCH_FROM ? (
          <TextField
            icon="search"
            placeholder="Search categories"
            value={query}
            onChangeText={setQuery}
            // Enter picks the only one left, or the first.
            onSubmitEditing={() => {
              if (asked && found[0]) onPick(found[0]);
            }}
            autoCorrect={false}
            accessibilityLabel="Search categories"
            testID="category-search"
          />
        ) : null}
        {found.length === 0 && who.length === 0 ? (
          <Text variant="body" tone="muted" testID="category-none">
            {`No category called "${query.trim()}".`}
          </Text>
        ) : (
          <SheetRows>
            {who.length > 0 ? (
              <Text variant="label" tone="muted" style={styles.heading}>
                {"Someone else's part"}
              </Text>
            ) : null}
            {who.map((p) => (
              <ListRow
                key={p.id}
                title={p.name}
                leading={<Avatar label={p.name} color={p.color} size="sm" />}
                trailing={
                  p.id === selectedId ? <Icon name="check" size="sm" tone="accent" /> : undefined
                }
                dense
                onPress={() => onPickPerson?.(p)}
                testID={`category-person-${p.id}`}
              />
            ))}
            {found.map((c) => (
              <Fragment key={c.id}>
                {!asked && sorted.length > SEARCH_FROM && headings.has(c.id) ? (
                  <Text variant="label" tone="muted" style={styles.heading}>
                    {headings.get(c.id)}
                  </Text>
                ) : null}
                <ListRow
                  title={c.name}
                  leading={<IconBadge icon={c.icon} color={c.color} size="sm" />}
                  trailing={
                    c.id === selectedId ? <Icon name="check" size="sm" tone="accent" /> : undefined
                  }
                  dense
                  onPress={() => onPick(c)}
                  testID={`category-${c.id}`}
                />
              </Fragment>
            ))}
          </SheetRows>
        )}
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  heading: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.md,
    paddingBottom: theme.space.xs,
  },
}));
