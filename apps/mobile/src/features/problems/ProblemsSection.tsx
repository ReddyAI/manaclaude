import {
  todayLocal,
  type Problem,
  type ProblemLine,
  type ProblemsResponse,
} from '@manaclaude/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button } from '../../design/components/Button';
import { HStack, VStack } from '../../design/components/Layout';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { api, BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { copyText } from '../assistants/copy';
import { textForClaude, titleOf, whenOf } from './problemText';
import { backendTakesThem, sendProblems, useProblems } from './problems';

const FIRST = 5;

/** One, with a button that copies all of it. */
function Row({
  title,
  about,
  text,
  testID,
}: {
  title: string;
  about: string;
  text: () => Promise<string>;
  testID: string;
}) {
  const [state, setState] = useState<'copying' | 'copied' | { error: string } | null>(null);
  const copy = async () => {
    setState('copying');
    try {
      const done = await copyText(await text());
      setState(done ? 'copied' : { error: "It couldn't be copied." });
    } catch (e) {
      if (!isSuperseded(e)) setState({ error: errorText(e) });
    }
  };
  return (
    <VStack gap="xs" testID={testID}>
      <Text variant="bodyStrong">{title}</Text>
      <Text variant="caption" tone="muted">
        {about}
      </Text>
      <HStack gap="sm" align="center" wrap>
        <Button
          label={state === 'copied' ? 'Copied' : 'Copy for Claude'}
          icon={state === 'copied' ? 'check' : 'copy'}
          size="sm"
          variant="secondary"
          loading={state === 'copying'}
          onPress={() => void copy()}
          testID={`${testID}-copy`}
        />
        {typeof state === 'object' && state ? (
          <Text variant="caption" tone="danger">
            {state.error}
          </Text>
        ) : null}
      </HStack>
    </VStack>
  );
}

/**
 * Status, "Problems": what went wrong in the app and in your backend in the last 90
 * days. First the ones that still wait on this phone.
 */
export function ProblemsSection({ ready, request }: { ready: boolean; request: string }) {
  const { waiting, older, numbers } = useProblems();
  // One that was just sent belongs in the list too.
  const sent = Object.keys(numbers).length;
  const [loaded, setLoaded] = useState<{
    request: string;
    problems?: ProblemLine[];
    older?: boolean;
    error?: string;
  } | null>(null);
  const [all, setAll] = useState(false);
  const today = todayLocal();

  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    void sendProblems()
      .then(() => api<ProblemsResponse>('GET', '/v1/problems'))
      .then(
        ({ problems }) => {
          backendTakesThem();
          if (live) setLoaded({ request, problems });
        },
        (e: unknown) => {
          if (!live || isSuperseded(e)) return;
          const old = e instanceof BackendError && e.status === 404;
          setLoaded({ request, ...(old ? { older: true } : { error: errorText(e) }) });
        },
      );
    return () => {
      live = false;
    };
  }, [ready, request, sent]);

  const now = loaded?.request === request ? loaded : null;
  const problems = now?.problems ?? [];
  const rows = [
    ...[...waiting]
      .reverse()
      .map((p) => (
        <Row
          key={p.id}
          title={titleOf(p)}
          about={`Waits on this phone, ${whenOf(p, today)}`}
          text={async () => textForClaude(p)}
          testID={`problem-${p.id}`}
        />
      )),
    ...problems.map((p) => (
      <Row
        key={p.number}
        title={titleOf(p)}
        about={`Problem ${p.number}, ${whenOf(p, today)}`}
        text={async () => textForClaude(await api<Problem>('GET', `/v1/problems/${p.number}`))}
        testID={`problem-${p.number}`}
      />
    )),
  ];
  const old = older || now?.older;
  if (!ready && rows.length === 0) return null;

  return (
    <Section title="Problems" padded>
      <View testID="status-problems">
        <VStack gap="md">
          {all ? rows : rows.slice(0, FIRST)}
          {rows.length > FIRST && !all ? (
            <HStack>
              <Button
                label={`Show all ${rows.length}`}
                size="sm"
                variant="ghost"
                onPress={() => setAll(true)}
                testID="problems-all"
              />
            </HStack>
          ) : null}
          {now?.error ? (
            <Text variant="body" tone="danger" testID="problems-error">
              {`The list couldn't be loaded. ${now.error}`}
            </Text>
          ) : old ? (
            <Text variant="body" tone="muted" testID="problems-older">
              Your backend needs an update first to keep these. Until then they wait on this phone.
            </Text>
          ) : now && rows.length === 0 ? (
            <Text variant="body" testID="problems-none">
              Nothing went wrong in the last 90 days.
            </Text>
          ) : null}
        </VStack>
      </View>
    </Section>
  );
}
