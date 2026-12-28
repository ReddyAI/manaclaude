import { useEffect, useState } from 'react';
import {
  CHANGE_DAYS,
  formatDayHeader,
  todayLocal,
  type Change,
  type ChangeWho,
} from '@manaclaude/shared';
import { IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip, TextField } from '../../design/components/Controls';
import { Banner, EmptyState } from '../../design/components/Decor';
import { Divided, VStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { ShowOlder } from '../../data/backend/ShowOlder';
import { useToday } from '../../data/selectors';
import { NeedsBackend } from '../backend/NeedsBackend';
import { changesError, loadChanges } from './activityApi';
import { grouped, KIND_FILTERS, WHO_FILTERS, type ChangeGroup } from './activityText';
import { ChangeGroupView, useNames } from './ChangeRows';

/** How long after the last letter it searches. */
const TYPING_MS = 350;

interface Loaded {
  /** What was asked for. */
  request: string;
  changes: Change[];
  next: number | null;
  error?: string;
}

/**
 * Activity (Settings, Your data): the record of changes, newest first. Who
 * changed what, and what it was before. It only shows; nothing is undone here.
 */
export function ActivityScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const today = useToday();
  const names = useNames();
  const [who, setWho] = useState<ChangeWho | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [text, setText] = useState('');
  const [round, setRound] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [older, setOlder] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setText(typed.trim()), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = {
    who: who ?? undefined,
    kinds: KIND_FILTERS.find((k) => k.id === kind)?.kinds,
    text,
  };
  const request = JSON.stringify([config.scope, round, who, kind, text]);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    loadChanges(query).then(
      ({ changes, next }) => live && setLoaded({ request, changes, next }),
      (e: unknown) => {
        if (live && !isSuperseded(e))
          setLoaded({ request, changes: [], next: null, error: changesError(e) });
      },
    );
    return () => {
      live = false;
    };
    // The request names everything the query is made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, request]);

  if (!ready)
    return (
      <Screen title="Activity" back="/settings" width="narrow" testID="screen-activity">
        <NeedsBackend why="Your backend writes down who changed what." />
      </Screen>
    );

  const showOlder = () => {
    if (!loaded?.next || older) return;
    setOlder(true);
    loadChanges({ ...query, before: loaded.next })
      .then(
        ({ changes, next }) =>
          // Another filter may have been picked meanwhile.
          setLoaded((l) =>
            l?.request === loaded.request ? { ...l, changes: [...l.changes, ...changes], next } : l,
          ),
        (e: unknown) => {
          if (!isSuperseded(e))
            setLoaded((l) =>
              l?.request === loaded.request ? { ...l, error: changesError(e) } : l,
            );
        },
      )
      .finally(() => setOlder(false));
  };

  const narrowed = who !== null || kind !== null || text !== '';
  const days: { day: string; groups: ChangeGroup[] }[] = [];
  for (const group of grouped(loaded?.changes ?? [])) {
    const day = todayLocal(new Date(group.changes[0]!.at));
    const last = days.at(-1);
    if (last?.day === day) last.groups.push(group);
    else days.push({ day, groups: [group] });
  }

  return (
    <Screen
      title="Activity"
      back="/settings"
      width="narrow"
      actions={
        <IconButton
          icon="refresh-cw"
          accessibilityLabel="Look again"
          onPress={() => setRound((r) => r + 1)}
          testID="activity-reload"
        />
      }
      testID="screen-activity"
    >
      <VStack gap="sm">
        <TextField
          icon="search"
          placeholder="Search names, amounts or what you said"
          value={typed}
          onChangeText={setTyped}
          accessibilityLabel="Search activity"
          testID="activity-search"
        />
        <ChipRow accessibilityLabel="Who" testID="activity-who">
          <Chip label="Everyone" selected={who === null} onPress={() => setWho(null)} />
          {WHO_FILTERS.map((f) => (
            <Chip
              key={f.who}
              label={f.label}
              selected={who === f.who}
              onPress={() => setWho(who === f.who ? null : f.who)}
              testID={`activity-who-${f.who}`}
            />
          ))}
        </ChipRow>
        <ChipRow accessibilityLabel="What" testID="activity-what">
          <Chip label="Everything" selected={kind === null} onPress={() => setKind(null)} />
          {KIND_FILTERS.map((f) => (
            <Chip
              key={f.id}
              label={f.label}
              selected={kind === f.id}
              onPress={() => setKind(kind === f.id ? null : f.id)}
              testID={`activity-what-${f.id}`}
            />
          ))}
        </ChipRow>
      </VStack>

      {loaded?.error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="activity-error">
            {loaded.error}
          </Text>
        </Banner>
      ) : null}
      {loaded === null ? (
        <Text variant="caption" tone="muted">
          Loading...
        </Text>
      ) : loaded.changes.length === 0 && !loaded.error ? (
        <Card>
          <EmptyState
            icon="clock"
            title={narrowed ? 'Nothing like that' : 'Nothing yet'}
            message={
              narrowed
                ? 'No change in the last half year fits what you picked.'
                : 'From now on every change is written down here, with who made it and what it was before.'
            }
            testID="activity-empty"
          />
        </Card>
      ) : null}
      {days.map(({ day, groups }) => (
        <Section key={day} title={formatDayHeader(day, today)}>
          <Divided>
            {groups.map((group) => (
              <ChangeGroupView key={group.key} group={group} names={names} />
            ))}
          </Divided>
        </Section>
      ))}
      <ShowOlder
        more={loaded?.next != null}
        loading={older}
        onPress={showOlder}
        testID="activity-older"
      />
      {loaded && loaded.changes.length > 0 && loaded.next === null ? (
        <Text variant="caption" tone="muted">
          {`It goes back ${CHANGE_DAYS} days. Older changes are removed at night.`}
        </Text>
      ) : null}
    </Screen>
  );
}
