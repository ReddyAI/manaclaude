import { useEffect, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip } from '../../design/components/Controls';
import { Icon } from '../../design/components/Icon';
import { VStack } from '../../design/components/Layout';
import { PressableScale } from '../../design/components/PressableScale';
import { Unread } from '../../design/components/Private';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { PAGE_LAYER } from '../../design/reach';
import { useSettings } from '../../data/settingsStore';
import { useHoldTabs } from '../../navigation/holdTabs';
import { goToScreen } from '../../navigation/navigate';
import { setPendingQuestion } from '../ask/pending';
import { AskClaude } from '../assistants/AskClaude';
import { SpokenField } from '../speech/SpokenField';
import { stopSpeaking } from '../speech/speaking';
import { startAssistant } from './assistant';
import { AssistantLayer } from './AssistantLayer';
import { isQuestion } from './cashCommand';
import { setComposer, useComposer } from './composer';
import { isOver, useAssistant } from './state';

const EXAMPLES = [
  'Add $12 for lunch today',
  'Set my restaurants budget to $300',
  'Open recurring',
  'How much did I spend on coffee?',
];
const LONGEST = 500;
const LABEL = 'Ask a question or tell the app what to do';

/** In every page's header on a wide screen: tell the app what to do, or ask it something. */
export function AssistantButton() {
  return (
    <Unread>
      <IconButton
        icon="bot"
        accessibilityLabel={LABEL}
        onPress={() => setComposer(true)}
        testID="ask-entry"
      />
    </Unread>
  );
}

/**
 * The same at the bottom right of every page on a phone, above the round button
 * for cash and quieter than it. It makes room for the keyboard, and for the
 * assistant while that has something to do.
 */
export function FloatingAssistantButton() {
  const phase = useAssistant()?.phase;
  const typing = useKeyboardUp();
  if (typing || (phase !== undefined && !isOver(phase))) return null;
  return (
    <Unread>
      <PressableScale
        onPress={() => setComposer(true)}
        pressHaptic="tap"
        accessibilityLabel={LABEL}
        testID="ask-entry"
        hitSlop={4}
      >
        <View style={styles.float}>
          <Icon name="bot" size="md" tone="muted" />
        </View>
      </PressableScale>
    </Unread>
  );
}

function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const watch = [
      Keyboard.addListener('keyboardDidShow', () => setUp(true)),
      Keyboard.addListener('keyboardDidHide', () => setUp(false)),
    ];
    return () => watch.forEach((w) => w.remove());
  }, []);
  return up;
}

/** What you type or say, and two things to do with it: have it done, or have it answered. */
function AssistantSheet() {
  const open = useComposer();
  const live = isBackendReady(useBackendConfig());
  const { aiEnabled } = useSettings();
  const [text, setText] = useState('');
  const said = text.trim();
  const close = () => {
    stopSpeaking();
    setComposer(false);
  };
  const tell = () => {
    if (!said) return;
    close();
    setText('');
    void startAssistant(said);
  };
  const ask = () => {
    if (!said) return;
    close();
    setText('');
    setPendingQuestion(said);
    goToScreen('/ask');
  };
  return (
    <BottomSheet
      visible={open}
      onClose={close}
      title="Ask or tell"
      footer={
        <SheetActions
          aside={
            live ? (
              <Button
                label="Ask"
                size="lg"
                variant="secondary"
                disabled={!said}
                accessibilityLabel="Ask this as a question"
                onPress={ask}
                testID="assistant-ask"
              />
            ) : null
          }
        >
          <Button
            label="Do it"
            size="lg"
            fullWidth
            disabled={!said}
            onPress={tell}
            testID="assistant-tell"
          />
        </SheetActions>
      }
      testID="assistant-sheet"
    >
      <VStack gap="md">
        <SpokenField
          accessibilityLabel="What to do or answer"
          placeholder="Add $45 at Shell for gas yesterday"
          value={text}
          onChangeText={setText}
          onSubmitEditing={live && isQuestion(said) ? ask : tell}
          maxLength={LONGEST}
          autoFocus
          multiline
          returnKeyType="go"
          submitBehavior="submit"
          // The browser's own way to say that Enter sends it.
          blurOnSubmit
          testID="assistant-text"
        />
        {said ? null : (
          <ChipRow inset="card" accessibilityLabel="Examples">
            {(live ? EXAMPLES : EXAMPLES.filter((_, i) => i % 2 === 0)).map((e, i) => (
              <Chip
                key={e}
                label={e}
                onPress={() => {
                  stopSpeaking();
                  setText(e);
                }}
                testID={`assistant-example-${i}`}
              />
            ))}
          </ChipRow>
        )}
        <Text variant="caption" tone="muted">
          &quot;Do it&quot; presses the buttons in front of you. Touch the screen to pause it. It
          asks when something is missing, never deletes anything, and leaves what goes out of the
          app to you.
        </Text>
        <Text variant="caption" tone="muted">
          {live
            ? 'Adding cash and opening a page are worked out on this device. For the rest, the AI you picked in Settings gets the text of the pages it opens.'
            : 'Without a backend it can add cash and open pages. The rest needs the AI there.'}
        </Text>
        {said && live && aiEnabled ? (
          <AskClaude
            text={said}
            brief
            onAsked={() => {
              close();
              setText('');
            }}
            testID="assistant-claude"
          />
        ) : null}
      </VStack>
    </BottomSheet>
  );
}

/** While it works, the page it works on stays in front. */
function HeldTabs() {
  const phase = useAssistant()?.phase;
  useHoldTabs(phase !== undefined && phase !== 'paused' && !isOver(phase));
  return null;
}

/** The sheet, and the bar and pointer in front of the pages. Drawn once, over everything. */
export function AssistantHost() {
  return (
    <>
      <HeldTabs />
      <AssistantSheet />
      <AssistantLayer layer={PAGE_LAYER} />
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  float: {
    width: theme.size.buttonMd,
    height: theme.size.buttonMd,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: theme.size.hairline,
    borderColor: theme.colors.border,
    boxShadow: `0px ${theme.layout.shadowOffsetY}px ${theme.layout.shadowRadius}px ${theme.colors.overlay}`,
  },
}));
