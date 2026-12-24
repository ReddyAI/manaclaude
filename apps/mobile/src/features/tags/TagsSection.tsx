import type { Tag } from '@manaclaude/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { Banner } from '../../design/components/Decor';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { refreshDataset } from '../../data/backend/sync';
import { useFinanceSelector } from '../../data/store';
import { deleteTag, mergeTag, putTag, putTagInData, sameName, TAG_NAME_MAX } from './actions';
import { NewTagField } from './NewTagField';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Tags on the Categories screen: every tag, a "New tag" field, and a sheet
 * per tag to rename it, merge it into another or delete it. The Worker does
 * each in one go; the data is loaded again after.
 */
export function TagsSection() {
  const tags = useFinanceSelector((d) => d.tags);
  const [open, setOpen] = useState<Tag | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sorted = [...tags].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <Section title="Tags" testID="tags-section">
        {notice ? (
          <View style={styles.pad}>
            <Banner tone="accent" icon="check">
              <Text variant="caption" testID="tags-notice">
                {notice}
              </Text>
            </Banner>
          </View>
        ) : null}
        {sorted.length > 0 ? (
          sorted.map((t) => (
            <ListRow
              key={t.id}
              title={t.name}
              onPress={() => {
                setNotice(null);
                setOpen(t);
              }}
              showChevron
              testID={`tag-row-${t.id}`}
            />
          ))
        ) : (
          <Text variant="body" tone="muted" style={styles.pad} testID="tags-empty">
            No tags yet.
          </Text>
        )}
        <View style={styles.pad}>
          <NewTagField onMade={(t) => setNotice(`Made the tag "${t.name}".`)} testID="tags-new" />
        </View>
      </Section>
      <TagSheet tag={open} tags={tags} onClose={() => setOpen(null)} onDone={setNotice} />
    </>
  );
}

function TagSheet({
  tag,
  tags,
  onClose,
  onDone,
}: {
  tag: Tag | null;
  tags: readonly Tag[];
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [shown, setShown] = useState<Tag | null>(tag);
  const [name, setName] = useState(tag?.name ?? '');
  const [target, setTarget] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'merge' | 'delete' | null>(null);
  const [busy, setBusy] = useState<'name' | 'merge' | 'delete' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (tag && tag.id !== shown?.id) {
    setShown(tag);
    setName(tag.name);
    setTarget(null);
    setConfirm(null);
    setProblem(null);
  }
  const t = tag ?? shown;
  const others = t ? tags.filter((x) => x.id !== t.id) : [];
  const targetName = others.find((x) => x.id === target)?.name ?? '';
  const trimmed = name.trim();
  const clash = t && trimmed ? sameName(others, trimmed) : undefined;

  const run = async (kind: 'name' | 'merge' | 'delete', work: () => Promise<string>) => {
    if (busy) return;
    setBusy(kind);
    setProblem(null);
    try {
      const text = await work();
      haptic('confirm');
      await refreshDataset();
      onDone(text);
      onClose();
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const rename = () => {
    if (!t || !trimmed || clash || trimmed === t.name) return;
    void run('name', async () => {
      const { tag: saved } = await putTag(t.id, { name: trimmed, color: t.color });
      putTagInData(saved);
      return `Renamed to "${saved.name}".`;
    });
  };
  const merge = () => {
    if (!t || !target) return;
    if (confirm !== 'merge') return setConfirm('merge');
    void run('merge', async () => {
      const r = await mergeTag(t.id, target);
      return `Merged "${t.name}" into "${targetName}": ${count(r.transactions, 'transaction', 'transactions')} and ${count(r.rules, 'rule', 'rules')} changed.`;
    });
  };
  const remove = () => {
    if (!t) return;
    if (confirm !== 'delete') return setConfirm('delete');
    void run('delete', async () => {
      const r = await deleteTag(t.id);
      return `Deleted "${t.name}" from ${count(r.transactions, 'transaction', 'transactions')} and ${count(r.rules, 'rule', 'rules')}.`;
    });
  };

  return (
    <BottomSheet
      visible={tag !== null}
      onClose={onClose}
      title={t?.name ?? 'Tag'}
      testID="tag-sheet"
    >
      {t ? (
        <VStack gap="lg">
          <VStack gap="sm">
            <TextField
              label="Name"
              value={name}
              onChangeText={setName}
              maxLength={TAG_NAME_MAX}
              error={
                clash ? `"${clash.name}" is already a tag. Merge into it below instead.` : undefined
              }
              testID="tag-name"
            />
            <Button
              label="Save the name"
              variant="secondary"
              disabled={!trimmed || trimmed === t.name || !!clash || busy !== null}
              loading={busy === 'name'}
              onPress={rename}
              testID="tag-save-name"
            />
          </VStack>
          <VStack gap="sm">
            <Text variant="bodyStrong">Merge into another tag</Text>
            <Text variant="caption" tone="muted">
              {`Transactions and rules with "${t.name}" get the tag you pick instead, then "${t.name}" is deleted.`}
            </Text>
            {others.length === 0 ? (
              <Text variant="caption" tone="muted">
                No other tag to merge into.
              </Text>
            ) : (
              <View style={styles.chips}>
                {others.map((x) => (
                  <Chip
                    key={x.id}
                    label={x.name}
                    selected={target === x.id}
                    onPress={() => {
                      setTarget(target === x.id ? null : x.id);
                      setConfirm(null);
                    }}
                    testID={`tag-merge-target-${x.id}`}
                  />
                ))}
              </View>
            )}
            <Button
              label={
                !target
                  ? 'Pick a tag above'
                  : confirm === 'merge'
                    ? `Merge into "${targetName}" for good`
                    : `Merge into "${targetName}"`
              }
              variant={confirm === 'merge' ? 'danger' : 'secondary'}
              disabled={!target || (busy !== null && busy !== 'merge')}
              loading={busy === 'merge'}
              onPress={merge}
              testID="tag-merge"
            />
          </VStack>
          <VStack gap="sm">
            <Text variant="caption" tone="muted">
              Deleting takes the tag off every transaction and out of every rule. A rule that only
              added this tag is turned off.
            </Text>
            <Button
              label={confirm === 'delete' ? `Delete "${t.name}" for good` : 'Delete tag'}
              variant="danger"
              disabled={busy !== null && busy !== 'delete'}
              loading={busy === 'delete'}
              onPress={remove}
              testID="tag-delete"
            />
          </VStack>
          {confirm ? (
            <Text variant="caption" tone="muted" testID="tag-confirm">
              Tap again to go ahead. This cannot be undone.
            </Text>
          ) : null}
          {problem ? (
            <Text variant="caption" tone="danger" testID="tag-problem">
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
  pad: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
}));
