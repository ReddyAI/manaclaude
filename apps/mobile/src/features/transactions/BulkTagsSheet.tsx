import { useMemo, useState } from 'react';
import { plainTags, type Id, type Transaction } from '@manaclaude/shared';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Dot } from '../../design/components/Controls';
import { Icon } from '../../design/components/Icon';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { SheetActions, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useFinanceSelector } from '../../data/store';
import { NewTagField } from '../tags/NewTagField';
import { tagCounts } from './bulk';

type Mark = 'all' | 'some' | 'none';

/**
 * Tags for many transactions at once. A dash is a tag only some of them have,
 * and it stays that way until you tap it: once for all of them, again for none.
 */
export function BulkTagsSheet({
  visible,
  transactions,
  onClose,
  onSave,
}: {
  visible: boolean;
  transactions: readonly Transaction[];
  onClose: () => void;
  onSave: (change: { add: Id[]; remove: Id[] }) => void;
}) {
  const { theme } = useUnistyles();
  const tags = useFinanceSelector((d) => plainTags(d.tags));
  const counts = useMemo(() => tagCounts(transactions), [transactions]);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<Id, boolean>>({});
  if (visible !== open) {
    setOpen(visible);
    if (visible) setPicked({});
  }
  const before = (id: Id): Mark => {
    const n = counts.get(id) ?? 0;
    return n === 0 ? 'none' : n === transactions.length ? 'all' : 'some';
  };
  const now = (id: Id): Mark => {
    const choice = picked[id];
    return choice === undefined ? before(id) : choice ? 'all' : 'none';
  };
  const changed = Object.entries(picked).filter(([id, on]) => before(id) !== (on ? 'all' : 'none'));
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Tags for ${transactions.length}`}
      footer={
        <SheetActions>
          <Button
            label="Save"
            disabled={changed.length === 0}
            onPress={() =>
              onSave({
                add: changed.filter(([, on]) => on).map(([id]) => id),
                remove: changed.filter(([, on]) => !on).map(([id]) => id),
              })
            }
            fullWidth
            testID="bulk-tags-save"
          />
        </SheetActions>
      }
      testID="bulk-tags-sheet"
    >
      <VStack gap="md">
        {tags.length === 0 ? (
          <Text variant="body" tone="muted">
            No tags yet. Make one below.
          </Text>
        ) : (
          <SheetRows>
            {tags.map((t) => {
              const mark = now(t.id);
              return (
                <ListRow
                  key={t.id}
                  title={t.name}
                  leading={<Dot color={theme.colors.category[t.color]} />}
                  trailing={
                    <View style={styles.mark(mark !== 'none')}>
                      {mark === 'none' ? null : (
                        <Icon name={mark === 'all' ? 'check' : 'minus'} size="xs" tone="onAccent" />
                      )}
                    </View>
                  }
                  dense
                  onPress={() => {
                    haptic('selection');
                    setPicked({ ...picked, [t.id]: mark !== 'all' });
                  }}
                  accessibilityLabel={`${t.name}, on ${mark === 'some' ? 'some' : mark} of them`}
                  testID={`bulk-tag-${t.id}`}
                />
              );
            })}
          </SheetRows>
        )}
        <NewTagField
          onMade={(tag) => setPicked({ ...picked, [tag.id]: true })}
          testID="bulk-new-tag"
        />
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  mark: (on: boolean) => ({
    width: theme.size.iconMd,
    height: theme.size.iconMd,
    borderRadius: theme.radius.sm,
    borderWidth: on ? 0 : theme.size.borderWidth,
    borderColor: theme.colors.borderStrong,
    backgroundColor: on ? theme.colors.accent : 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  }),
}));
