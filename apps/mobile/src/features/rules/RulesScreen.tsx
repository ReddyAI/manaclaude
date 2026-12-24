import type { Rule } from '@manaclaude/shared';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Badge, Switch } from '../../design/components/Controls';
import { Banner, EmptyState } from '../../design/components/Decor';
import { HStack } from '../../design/components/Layout';
import { PressableRow } from '../../design/components/PressableRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import {
  applyRulesNow,
  rulesStore,
  setRuleEnabled,
  setRulesNotice,
  useRulesNotice,
} from './actions';
import { describeRule } from './rules';
import { useRuleNames } from './useRuleNames';

/**
 * Rules from the Worker (GET /v1/rules), lowest priority number first. Each
 * can be turned on and off here, opened to change or delete it, and all of
 * them can be applied to the transactions already stored.
 */
export function RulesScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { value: rules, loading, error } = rulesStore.use();
  const notice = useRulesNotice();
  const names = useRuleNames();
  const { theme } = useUnistyles();
  const [pulling, setPulling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const [problemScope, setProblemScope] = useState(config.scope);
  if (problemScope !== config.scope) {
    setProblemScope(config.scope);
    setProblem(null);
  }

  useEffect(() => {
    if (ready) void rulesStore.load();
  }, [ready, config.scope]);
  // A line about the last change belongs to this visit of the list and this backend only.
  useEffect(() => () => setRulesNotice(null), []);
  const shownScope = useRef(config.scope);
  useEffect(() => {
    if (shownScope.current === config.scope) return;
    shownScope.current = config.scope;
    setRulesNotice(null);
  }, [config.scope]);

  if (!ready) {
    return (
      <Screen title="Rules" back="/settings" width="narrow" testID="screen-rules">
        <NeedsBackend why="Rules are kept and run on your backend." />
      </Screen>
    );
  }

  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setProblem(null);
    setRulesNotice(null);
    try {
      await work();
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const addRule = () => router.push({ pathname: '/rules/[id]', params: { id: 'new' } });

  const row = (rule: Rule) => (
    <View key={rule.id} style={styles.row} testID={`rule-${rule.id}`}>
      <PressableRow
        onPress={() => router.push({ pathname: '/rules/[id]', params: { id: rule.id } })}
        accessibilityLabel={`${rule.name}, change`}
        pressHaptic="tap"
        style={styles.body}
        testID={`rule-open-${rule.id}`}
      >
        <HStack gap="xs">
          <Text variant="bodyStrong" numberOfLines={1} style={styles.name}>
            {rule.name}
          </Text>
          {!rule.enabled ? <Badge label="Off" /> : null}
          {rule.source === 'learned' ? <Badge label="Learned" tone="accent" /> : null}
        </HStack>
        <Text variant="caption" tone="muted" numberOfLines={3}>
          {describeRule(rule, names)}
        </Text>
      </PressableRow>
      <View style={styles.switch}>
        <Switch
          value={rule.enabled}
          disabled={busy !== null}
          onValueChange={(on) => void run(rule.id, () => setRuleEnabled(rule, on))}
          accessibilityLabel={`${rule.name} on`}
          testID={`rule-enabled-${rule.id}`}
        />
      </View>
    </View>
  );

  return (
    <Screen
      title="Rules"
      back="/settings"
      actions={
        <>
          <IconButton
            icon="refresh-cw"
            accessibilityLabel="Reload rules"
            onPress={() => void rulesStore.load()}
            testID="rules-reload"
          />
          <IconButton
            icon="plus"
            accessibilityLabel="Add a rule"
            onPress={addRule}
            testID="rule-add"
          />
        </>
      }
      width="narrow"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={theme.colors.accent}
          colors={[theme.colors.accent]}
          onRefresh={() => {
            setPulling(true);
            void rulesStore.load().finally(() => setPulling(false));
          }}
        />
      }
      testID="screen-rules"
    >
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="rules-error">
            {error}
          </Text>
        </Banner>
      ) : null}
      {problem ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="rules-problem">
            {problem}
          </Text>
        </Banner>
      ) : null}
      {notice ? (
        <Banner tone="accent" icon="check">
          <Text variant="caption" testID="rules-notice">
            {notice}
          </Text>
        </Banner>
      ) : null}
      {rules === null ? (
        loading ? (
          <Text variant="caption" tone="muted" testID="rules-loading">
            Loading...
          </Text>
        ) : null
      ) : rules.length === 0 ? (
        <Card>
          <EmptyState
            icon="funnel"
            title="No rules yet"
            message='A rule could say: if the name contains "uber", set the category to Transport.'
            actionLabel="Add a rule"
            onAction={addRule}
          />
        </Card>
      ) : (
        <>
          <Section>{rules.map(row)}</Section>
          <HStack>
            <Button
              label="Apply rules to stored transactions"
              variant="secondary"
              disabled={busy !== null || rules.every((r) => !r.enabled)}
              loading={busy === 'run'}
              onPress={() => void run('run', applyRulesNow)}
              testID="rules-run"
            />
          </HStack>
        </>
      )}
      <Text variant="label" tone="muted">
        Rules run on transactions as they arrive from a sync or an import. Saving one also applies
        every rule that is on to the transactions already stored. A rule never changes something you
        edited by hand, and turning it off or deleting it does not undo what it changed.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  // The switch sits beside the row, so pressing one never lights up the other.
  row: { flexDirection: 'row', alignItems: 'center' },
  body: {
    flex: 1,
    gap: theme.space.xxs,
    paddingLeft: theme.space.lg,
    paddingRight: theme.space.md,
    paddingVertical: theme.space.md,
  },
  name: { flexShrink: 1 },
  switch: { paddingRight: theme.space.lg },
}));
