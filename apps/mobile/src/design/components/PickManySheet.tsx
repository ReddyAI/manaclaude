import { Fragment, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { haptic } from '../haptics';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { TextField } from './Controls';
import { Icon } from './Icon';
import { VStack } from './Layout';
import { ListRow } from './ListRow';
import { SheetActions, SheetRows } from './SheetActions';
import { Text } from './Text';

export interface PickItem {
  id: string;
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  /** Items of one group stand together under its name, which picks them all. */
  group?: string;
}

/** A list longer than this gets a search field, and headings. */
const SEARCH_FROM = 8;

/** Whether something is chosen: a filled circle with a check, or an empty one. */
export function CheckMark({ on }: { on: boolean }) {
  return (
    <View style={styles.mark(on)}>
      {on ? <Icon name="check" size="xs" tone="onAccent" /> : null}
    </View>
  );
}

/** Pick any number of things from a sheet: categories, accounts, tags, people. */
export function PickManySheet({
  visible,
  onClose,
  title,
  items,
  selected,
  onChange,
  noun,
  empty,
  footnote,
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  items: readonly PickItem[];
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  /** What they are, in the plural: "categories". */
  noun: string;
  /** Said when there is nothing to pick from. */
  empty?: string;
  /** Under the list: a field that makes a new one. */
  footnote?: ReactNode;
  testID: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(visible);
  // Each time it opens it starts with the whole list.
  if (visible !== open) {
    setOpen(visible);
    if (visible) setQuery('');
  }
  const chosen = new Set(selected);
  const asked = query.trim().toLowerCase();
  const found = asked ? items.filter((i) => i.title.toLowerCase().includes(asked)) : items;
  const grouped = !asked && items.length > SEARCH_FROM;
  const inGroup = (group: string) => items.filter((i) => i.group === group);

  const toggle = (id: string) => {
    haptic('selection');
    onChange(chosen.has(id) ? selected.filter((s) => s !== id) : [...selected, id]);
  };
  const toggleGroup = (group: string) => {
    haptic('selection');
    const ids = inGroup(group).map((i) => i.id);
    const all = ids.every((id) => chosen.has(id));
    onChange(
      all
        ? selected.filter((id) => !ids.includes(id))
        : [...selected, ...ids.filter((id) => !chosen.has(id))],
    );
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      footer={
        <SheetActions
          aside={
            selected.length > 0 ? (
              <Button
                label="Clear"
                variant="secondary"
                onPress={() => onChange([])}
                testID={`${testID}-clear`}
              />
            ) : null
          }
        >
          <Button label="Done" onPress={onClose} fullWidth testID={`${testID}-done`} />
        </SheetActions>
      }
      testID={testID}
    >
      <VStack gap="sm">
        {items.length > SEARCH_FROM ? (
          <TextField
            icon="search"
            placeholder={`Search ${noun}`}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            accessibilityLabel={`Search ${noun}`}
            testID={`${testID}-search`}
          />
        ) : null}
        {items.length === 0 && empty ? (
          <Text variant="body" tone="muted">
            {empty}
          </Text>
        ) : found.length === 0 && asked ? (
          <Text variant="body" tone="muted" testID={`${testID}-none`}>
            {`Nothing called "${query.trim()}".`}
          </Text>
        ) : (
          <SheetRows>
            {found.map((item, i) => (
              <Fragment key={item.id}>
                {grouped && item.group && found[i - 1]?.group !== item.group ? (
                  <View style={styles.heading}>
                    <Text variant="label" tone="muted" style={styles.headingText}>
                      {item.group}
                    </Text>
                    <Text
                      variant="label"
                      tone="accent"
                      onPress={() => toggleGroup(item.group!)}
                      accessibilityRole="button"
                      accessibilityLabel={`${inGroup(item.group).every((x) => chosen.has(x.id)) ? 'Take out' : 'Pick'} all of ${item.group}`}
                      testID={`${testID}-group-${item.group}`}
                    >
                      {inGroup(item.group).every((x) => chosen.has(x.id)) ? 'None' : 'All'}
                    </Text>
                  </View>
                ) : null}
                <ListRow
                  title={item.title}
                  subtitle={item.subtitle}
                  leading={item.leading}
                  trailing={<CheckMark on={chosen.has(item.id)} />}
                  dense
                  onPress={() => toggle(item.id)}
                  accessibilityLabel={`${item.title}, ${chosen.has(item.id) ? 'picked' : 'not picked'}`}
                  testID={`${testID}-${item.id}`}
                />
              </Fragment>
            ))}
          </SheetRows>
        )}
        {footnote}
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  mark: (on: boolean) => ({
    width: theme.size.iconMd,
    height: theme.size.iconMd,
    borderRadius: theme.radius.pill,
    borderWidth: on ? 0 : theme.size.borderWidth,
    borderColor: theme.colors.borderStrong,
    backgroundColor: on ? theme.colors.accent : 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  }),
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.md,
    paddingBottom: theme.space.xs,
  },
  headingText: { flex: 1 },
}));
