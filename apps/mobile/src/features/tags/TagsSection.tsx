import { plainTags, type Tag } from '@manaclaude/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { Banner } from '../../design/components/Decor';
import { ChipSet, Form, FormGroup } from '../../design/components/Form';
import { Icon } from '../../design/components/Icon';
import { Divider } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { SheetActions, SheetConfirm, SheetRows } from '../../design/components/SheetActions';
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
  const tags = useFinanceSelector((d) => plainTags(d.tags));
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
  const [ask, setAsk] = useState<{ kind: 'delete' } | { kind: 'merge'; into: Tag } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A fresh form for each tag, and again each time it is opened.
  if (tag !== shown) {
    if (tag && tag.id !== shown?.id) {
      setName(tag.name);
      setAsk(null);
      setProblem(null);
    }
    setShown(tag);
  }
  const t = tag;
  const others = t ? tags.filter((x) => x.id !== t.id) : [];
  const trimmed = name.trim();
  const clash = t && trimmed ? sameName(others, trimmed) : undefined;

  const run = async (work: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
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
      setBusy(false);
      setAsk(null);
    }
  };

  const footer = !t ? null : ask?.kind === 'delete' ? (
    <SheetConfirm
      question={`Delete "${t.name}"? It comes off every transaction and out of every rule. This can't be undone.`}
      label="Delete"
      loading={busy}
      onConfirm={() =>
        void run(async () => {
          const r = await deleteTag(t.id);
          return `Deleted "${t.name}" from ${count(r.transactions, 'transaction', 'transactions')} and ${count(r.rules, 'rule', 'rules')}.`;
        })
      }
      onKeep={() => setAsk(null)}
      testID="tag-delete-confirm"
      questionTestID="tag-delete-ask"
    />
  ) : ask?.kind === 'merge' ? (
    <SheetConfirm
      question={`Merge "${t.name}" into "${ask.into.name}"? Transactions and rules get "${ask.into.name}" instead, then "${t.name}" is deleted. This can't be undone.`}
      label="Merge"
      keepLabel="Keep both"
      loading={busy}
      onConfirm={() => {
        const into = ask.into;
        void run(async () => {
          const r = await mergeTag(t.id, into.id);
          return `Merged "${t.name}" into "${into.name}": ${count(r.transactions, 'transaction', 'transactions')} and ${count(r.rules, 'rule', 'rules')} changed.`;
        });
      }}
      onKeep={() => setAsk(null)}
      testID="tag-merge-confirm"
      questionTestID="tag-merge-ask"
    />
  ) : (
    <SheetActions
      note={
        problem ? (
          <Text variant="caption" tone="danger" testID="tag-problem">
            {problem}
          </Text>
        ) : null
      }
    >
      <Button
        label="Save"
        disabled={!trimmed || trimmed === t.name || !!clash}
        loading={busy}
        onPress={() =>
          void run(async () => {
            const { tag: saved } = await putTag(t.id, { name: trimmed, color: t.color });
            putTagInData(saved);
            return `Renamed to "${saved.name}".`;
          })
        }
        fullWidth
        testID="tag-save"
      />
    </SheetActions>
  );

  return (
    <BottomSheet
      visible={t !== null}
      onClose={onClose}
      title={t?.name ?? ''}
      footer={footer}
      testID="tag-sheet"
    >
      {t ? (
        <Form>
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
          {others.length > 0 ? (
            <FormGroup
              label="Merge into another tag"
              note={`Pick the tag that should replace "${t.name}" everywhere.`}
            >
              <ChipSet>
                {others.map((x) => (
                  <Chip
                    key={x.id}
                    label={x.name}
                    selected={ask?.kind === 'merge' && ask.into.id === x.id}
                    onPress={() => setAsk({ kind: 'merge', into: x })}
                    testID={`tag-merge-target-${x.id}`}
                  />
                ))}
              </ChipSet>
            </FormGroup>
          ) : null}
          <Divider />
          <SheetRows>
            <ListRow
              title="Delete"
              subtitle="Takes it off every transaction and out of every rule. A rule that only added this tag is turned off."
              subtitleLines={2}
              leading={<Icon name="trash" size="md" tone="muted" />}
              onPress={() => setAsk({ kind: 'delete' })}
              testID="tag-delete"
            />
          </SheetRows>
        </Form>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  pad: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
}));
