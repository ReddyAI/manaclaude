import { useSegments } from 'expo-router';
import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { Text as PlainText, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Icon } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { pageName } from '../../navigation/breadcrumbs';
import { goToScreen } from '../../navigation/navigate';
import { reportProblem, useProblems } from './problems';
import { appIsUp } from './watch';

/**
 * What is shown in place of a part of the app that can't be drawn. The error is
 * reported, and everything around that part goes on.
 */

interface CatchProps {
  children: ReactNode;
  /** What stands there instead. */
  instead: (id: string | null, again: () => void) => ReactNode;
  /** When this changes it is tried again. */
  until?: string;
}

class Catch extends Component<CatchProps, { failed: boolean; id: string | null }> {
  override state = { failed: false, id: null };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(e: unknown, info: ErrorInfo) {
    this.setState({ id: reportProblem('page', e, info.componentStack) });
  }

  override componentDidUpdate(before: CatchProps) {
    if (this.state.failed && before.until !== this.props.until) this.again();
  }

  again = () => this.setState({ failed: false, id: null });

  override render() {
    return this.state.failed ? this.props.instead(this.state.id, this.again) : this.props.children;
  }
}

/** Where to read about it: by its number once your backend has it. */
function noted(id: string | null, numbers: Readonly<Record<string, number>>): string {
  const number = id === null ? undefined : numbers[id];
  return `${number === undefined ? "It's noted" : `It's problem ${number}`} in Settings, Status and updates, where you can copy it for Claude.`;
}

function BrokenPage({ id, again, home }: { id: string | null; again: () => void; home: boolean }) {
  const { numbers } = useProblems();
  const title = pageName(useSegments() as string[]);
  return (
    <Screen title={title} back={home ? undefined : '/'} width="narrow" testID="screen-broken">
      <Card>
        <VStack gap="md" align="center">
          <Icon name="triangle-alert" size="lg" tone="faint" />
          <Text variant="headline" align="center" accessibilityRole="header">
            Something went wrong here
          </Text>
          <Text variant="body" tone="muted" align="center" testID="broken-noted">
            {noted(id, numbers)}
          </Text>
          <HStack gap="sm" wrap>
            <Button label="Try again" onPress={again} testID="broken-again" />
            {home ? null : (
              <Button
                label="Go home"
                variant="secondary"
                onPress={() => goToScreen('/')}
                testID="broken-home"
              />
            )}
          </HStack>
        </VStack>
      </Card>
    </Screen>
  );
}

/** Around each page. The lock, the assistant and the other pages stay as they are. */
export function PageBoundary({ children, home = false }: { children: ReactNode; home?: boolean }) {
  return (
    <Catch instead={(id, again) => <BrokenPage id={id} again={again} home={home} />}>
      {children}
    </Catch>
  );
}

/** For the `screenLayout` of a navigator. */
export const pageLayout = ({
  children,
  route,
}: {
  children: ReactNode;
  route: { name: string };
}) => <PageBoundary home={route.name === 'index'}>{children}</PageBoundary>;

/** Around what isn't a page, such as the assistant. It is away until another page opens. */
export function AsideBoundary({ children }: { children: ReactNode }) {
  const page = (useSegments() as string[]).join('/');
  return (
    <Catch until={page} instead={() => null}>
      {children}
    </Catch>
  );
}

/**
 * Around everything, the lock too: when even that can't be drawn, nothing of yours
 * is on the screen. It uses none of the app's own parts, since one of them broke.
 */
export function AppBoundary({ children }: { children: ReactNode }) {
  useEffect(appIsUp, []);
  return (
    <Catch
      instead={(_id, again) => (
        <View style={styles.all} testID="app-broken">
          <PlainText style={styles.words}>
            Passbook ran into something it can&apos;t get past.
          </PlainText>
          <PlainText style={styles.again} accessibilityRole="button" onPress={again}>
            Try again
          </PlainText>
        </View>
      )}
    >
      {children}
    </Catch>
  );
}

const styles = StyleSheet.create((theme) => ({
  all: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.lg,
    padding: theme.space.xl,
    backgroundColor: theme.colors.canvas,
  },
  words: { ...theme.type.body, color: theme.colors.text, textAlign: 'center' },
  again: { ...theme.type.bodyStrong, color: theme.colors.accent, padding: theme.space.md },
}));
