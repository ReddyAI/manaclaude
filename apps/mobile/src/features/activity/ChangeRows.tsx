import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import type { Change } from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { Icon } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { PressableRow } from '../../design/components/PressableRow';
import { Text } from '../../design/components/Text';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import {
  changeText,
  countsText,
  fieldLines,
  KIND_ICON,
  lineText,
  timeText,
  whoText,
  whyText,
  type ChangeGroup,
  type Names,
} from './activityText';

/** What names the ids in a change have now. */
export function useNames(): Names {
  const { accountsById, categoriesById, transactionsById } = useLookups();
  const { categoryGroups, tags } = useFinance();
  return {
    accountsById,
    categoriesById,
    transactionsById,
    groupsById: new Map(categoryGroups.map((g) => [g.id, g])),
    tagsById: new Map(tags.map((t) => [t.id, t])),
  };
}

/** One change: a sentence, the fields with what they were, and why when an AI chose it. */
export function ChangeRow({ change, names }: { change: Change; names: Names }) {
  const lines = fieldLines(change, names);
  const why = whyText(change);
  const opens =
    change.kind === 'transaction' &&
    change.item !== null &&
    names.transactionsById.has(change.item);
  const row = (
    <HStack gap="md" align="flex-start" style={styles.row}>
      <View style={styles.icon}>
        <Icon name={KIND_ICON[change.kind]} size="sm" tone="muted" />
      </View>
      <VStack gap="xxs" style={styles.body}>
        <Text variant="body" testID={`change-${change.id}`}>
          {changeText(change)}
        </Text>
        {change.kind === 'run' && change.what !== 'restored' ? (
          <Text variant="caption" tone="muted">
            {countsText(change.detail?.counts)}
          </Text>
        ) : null}
        {lines.map((line) => (
          <Text key={line.field} variant="caption" tone="muted">
            {lineText(line, change.what)}
          </Text>
        ))}
        {why ? (
          <Text variant="caption" tone="muted">
            {why}
          </Text>
        ) : null}
      </VStack>
      {opens ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
    </HStack>
  );
  return opens ? (
    <PressableRow
      onPress={() => goTo(`/transactions/${change.item}`)}
      pressHaptic="tap"
      accessibilityLabel={`${changeText(change)}. Open the transaction`}
      reach={{ id: `change-open-${change.id}` }}
      testID={`change-open-${change.id}`}
    >
      {row}
    </PressableRow>
  ) : (
    row
  );
}

/** Shown of what one action did, before "Show all". */
const FIRST = 4;

/** What one action did: who and when, the sentence the assistant was given, and each change. */
export function ChangeGroupView({ group, names }: { group: ChangeGroup; names: Names }) {
  const [all, setAll] = useState(false);
  const { changes } = group;
  const first = changes[0]!;
  const said = changes.find((c) => c.detail?.said)?.detail?.said;
  const shown = all ? changes : changes.slice(0, FIRST);
  return (
    <View style={styles.group} testID={`changes-${group.key}`}>
      <HStack gap="sm" justify="space-between" style={styles.head}>
        <Text variant="label" numberOfLines={1} style={styles.body}>
          {whoText(first)}
        </Text>
        <Text variant="caption" tone="muted">
          {timeText(first.at)}
        </Text>
      </HStack>
      {said ? (
        <Text variant="caption" tone="muted" style={styles.said}>
          {`You said: "${said}"`}
        </Text>
      ) : null}
      {shown.map((change) => (
        <ChangeRow key={change.id} change={change} names={names} />
      ))}
      {shown.length < changes.length ? (
        <HStack style={styles.more}>
          <Button
            label={`Show all ${changes.length}`}
            size="sm"
            variant="ghost"
            onPress={() => setAll(true)}
            testID={`changes-all-${group.key}`}
          />
        </HStack>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  group: { paddingVertical: theme.space.md, gap: theme.space.xs },
  head: { paddingHorizontal: theme.space.lg, alignItems: 'baseline' },
  said: { paddingHorizontal: theme.space.lg },
  row: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.xs },
  // The icon stands level with the first line of text.
  icon: { paddingTop: theme.space.xxs },
  body: { flex: 1 },
  more: { paddingHorizontal: theme.space.sm },
}));
