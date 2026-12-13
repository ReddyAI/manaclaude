import type { Category, CategoryGroup, CategoryKind } from '@manaclaude/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Chip, TextField } from '../../design/components/Controls';
import { SectionHeader } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { errorText, isSuperseded } from '../../data/backend/client';
import { addGroup, moveGroup, removeGroup, renameGroup } from './actions';
import { CATEGORY_NAME_MAX, groupNameProblem, KIND_LABEL } from './categories';

const KINDS: CategoryKind[] = ['expense', 'income', 'transfer'];

/**
 * The groups categories sit in (Codex's #74): add one, rename it, move it up
 * or down, and delete one with no categories. Groups are part of the data,
 * which is loaded again after each change.
 */
export function GroupsSection({
  groups,
  categories,
}: {
  groups: readonly CategoryGroup[];
  categories: readonly Category[];
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [tried, setTried] = useState(false);

  const sorted = [...groups].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const used = (id: string) => categories.filter((c) => c.groupId === id).length;

  const run = async (id: string, work: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(id);
    setProblem(null);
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

  const editingGroup = sorted.find((g) => g.id === editing) ?? null;
  const nameError = adding
    ? groupNameProblem(name, groups, kind)
    : editingGroup
      ? groupNameProblem(name, groups, editingGroup.kind, editingGroup.id)
      : null;

  const save = () => {
    setTried(true);
    if (nameError) return;
    const trimmed = name.trim();
    const work = adding
      ? () => addGroup({ name: trimmed, kind })
      : editingGroup
        ? () => renameGroup(editingGroup.id, trimmed)
        : null;
    if (!work) return;
    void run('save', work).then((ok) => {
      if (!ok) return;
      setAdding(false);
      setEditing(null);
      setName('');
      setTried(false);
    });
  };

  const form = (
    <VStack gap="sm" testID="group-form">
      <TextField
        label={adding ? 'New group' : 'Group name'}
        value={name}
        onChangeText={setName}
        maxLength={CATEGORY_NAME_MAX + 20}
        error={tried && nameError ? nameError : undefined}
        testID="group-name"
      />
      {adding ? (
        <HStack gap="xs" wrap>
          {KINDS.map((k) => (
            <Chip
              key={k}
              label={KIND_LABEL[k]}
              selected={kind === k}
              onPress={() => setKind(k)}
              testID={`group-kind-${k}`}
            />
          ))}
        </HStack>
      ) : null}
      <HStack gap="sm">
        <Button
          label={adding ? 'Add the group' : 'Save the name'}
          size="sm"
          loading={busy === 'save'}
          onPress={save}
          testID="group-save"
        />
        <Button
          label="Cancel"
          size="sm"
          variant="ghost"
          onPress={() => {
            setAdding(false);
            setEditing(null);
            setTried(false);
          }}
        />
      </HStack>
    </VStack>
  );

  return (
    <View testID="category-groups">
      <SectionHeader title="Groups" />
      <VStack gap="sm">
        <Card padding="none">
          {sorted.map((g, i) => {
            const n = used(g.id);
            return (
              <View key={g.id} style={styles.row} testID={`group-row-${g.id}`}>
                <HStack gap="sm" align="center" justify="space-between">
                  <VStack flex={1}>
                    <Text variant="bodyStrong">{g.name}</Text>
                    <Text variant="caption" tone="muted">
                      {`${KIND_LABEL[g.kind].split(' (')[0]} · ${n} ${n === 1 ? 'category' : 'categories'}`}
                    </Text>
                  </VStack>
                  <IconButton
                    icon="chevron-up"
                    accessibilityLabel={`Move ${g.name} up`}
                    disabled={i === 0 || busy !== null}
                    onPress={() => void run(g.id, () => moveGroup(groups, g.id, -1))}
                    testID={`group-up-${g.id}`}
                  />
                  <IconButton
                    icon="chevron-down"
                    accessibilityLabel={`Move ${g.name} down`}
                    disabled={i === sorted.length - 1 || busy !== null}
                    onPress={() => void run(g.id, () => moveGroup(groups, g.id, 1))}
                    testID={`group-down-${g.id}`}
                  />
                </HStack>
                {editing === g.id ? (
                  form
                ) : (
                  <HStack gap="sm">
                    <Button
                      label="Rename"
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onPress={() => {
                        setAdding(false);
                        setEditing(g.id);
                        setName(g.name);
                        setTried(false);
                      }}
                      testID={`group-rename-${g.id}`}
                    />
                    {n === 0 ? (
                      <Button
                        label="Delete"
                        size="sm"
                        variant="ghost"
                        loading={busy === g.id}
                        disabled={busy !== null}
                        onPress={() => void run(g.id, () => removeGroup(g.id))}
                        testID={`group-delete-${g.id}`}
                      />
                    ) : null}
                  </HStack>
                )}
              </View>
            );
          })}
        </Card>
        {adding ? (
          form
        ) : (
          <HStack>
            <Button
              label="Add a group"
              icon="plus"
              size="sm"
              variant="secondary"
              onPress={() => {
                setEditing(null);
                setAdding(true);
                setName('');
                setTried(false);
              }}
              testID="group-add"
            />
          </HStack>
        )}
        <Text variant="caption" tone="muted">
          Only an empty group can be deleted. Move or delete its categories first.
        </Text>
        {problem ? (
          <Text variant="caption" tone="danger" testID="groups-problem">
            {problem}
          </Text>
        ) : null}
      </VStack>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    gap: theme.space.xs,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderBottomWidth: theme.size.hairline,
    borderColor: theme.colors.border,
  },
}));
