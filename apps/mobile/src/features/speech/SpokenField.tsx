import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Linking, Platform, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { getFinance } from '../../data/store';
import { Button, IconButton } from '../../design/components/Button';
import { TextField, type TextFieldProps } from '../../design/components/Controls';
import { HStack } from '../../design/components/Layout';
import { Unread } from '../../design/components/Private';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { languageName } from './language';
import { canSpeak, getPack } from './recognizer';
import { speak, type Speaking } from './speaking';
import type { Problem } from './types';
import { together, yourNames } from './words';

type Note = Problem | { kind: 'downloading' | 'ready' | 'later' } | { kind: 'noPack'; why: string };

const DEVICE = Platform.OS === 'web' ? 'browser' : 'phone';

function textOf(note: Note): string {
  switch (note.kind) {
    case 'refused':
      if (!note.forGood) return 'To speak, tap the microphone again and allow Passbook to use it.';
      return Platform.OS === 'web'
        ? 'The microphone is blocked for this page. Allow it at the start of the address bar.'
        : "The microphone is off for Passbook. Turn it on in the phone's settings, under Permissions.";
    case 'pack':
      return `Your ${DEVICE} can write down what you say without the internet, once it has its offline pack for ${languageName(note.lang)}.`;
    case 'downloading':
      return 'Downloading the offline pack. You can type meanwhile.';
    case 'ready':
      return 'The offline pack is here. Tap the microphone and speak.';
    case 'later':
      return 'Your phone will download the offline pack in its own time, often only on Wi-Fi. If it asked you something, say yes there. Then tap the microphone again.';
    case 'noPack':
      return `The offline pack could not be downloaded (${note.why}). Check the connection and try again.`;
    case 'unsupported':
      return `Your ${DEVICE} has no offline speech recognition that Passbook can use${note.why ? ` (${note.why})` : ''}, so nothing was recorded.${Platform.OS === 'web' ? '' : ' The microphone on your keyboard can write here too.'}`;
    case 'silence':
      return 'Nothing was heard. Tap the microphone and try again.';
    case 'busy':
      return 'The microphone is in use by something else. Try again in a moment.';
    case 'failed':
      return `Your ${DEVICE} stopped listening (${note.code}). Tap the microphone and try again.`;
  }
}

/**
 * A text field you can speak into. What you say is written down as you say it,
 * after what is there already, by the device itself and without the internet.
 * Nothing is sent by it: you read the words, change them if need be, and go on.
 */
export function SpokenField(props: TextFieldProps) {
  return canSpeak() ? <FieldWithMicrophone {...props} /> : <TextField {...props} />;
}

function FieldWithMicrophone({
  value = '',
  onChangeText,
  maxLength,
  placeholder,
  editable = true,
  testID,
  ...rest
}: TextFieldProps) {
  const { theme } = useUnistyles();
  const [phase, setPhase] = useState<'off' | 'starting' | 'listening'>('off');
  const [note, setNote] = useState<Note | null>(null);
  const speaking = useRef<Speaking | null>(null);
  const level = useSharedValue(0);
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: 1.15 + level.get() * 0.5 }] }));
  const { fast } = theme.motion;

  const listen = () => {
    const before = value;
    Keyboard.dismiss();
    // Whatever still listened ends first, and says so.
    speaking.current = speak(yourNames(getFinance()), {
      start: () => {
        haptic('toggleOn');
        setPhase('listening');
      },
      words: (all) => {
        const text = together(before, all, maxLength);
        onChangeText?.(text);
        if (text.length === maxLength) speaking.current?.finish();
      },
      volume: (now) => level.set(withTiming(now, { duration: fast })),
      end: (problem) => {
        level.set(0);
        setPhase('off');
        setNote(problem);
      },
    });
    setNote(null);
    setPhase('starting');
  };
  // The last words can still come in after it.
  const finish = () => {
    speaking.current?.finish();
    level.set(0);
    setPhase('off');
  };

  // What is in it was sent, or the page is gone.
  useEffect(() => {
    if (!editable) speaking.current?.cancel();
    return () => speaking.current?.cancel();
  }, [editable]);
  // Not while you are in another app. The phone's question about the microphone counts as one.
  useEffect(() => {
    if (phase !== 'listening') return undefined;
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'background') speaking.current?.cancel();
    });
    return () => watch.remove();
  }, [phase]);

  const download = async (lang: string) => {
    setNote({ kind: 'downloading' });
    try {
      const got = await getPack(lang);
      setNote({ kind: got });
    } catch (e) {
      setNote({ kind: 'noPack', why: (e as { code?: string }).code ?? (e as Error).message });
    }
  };

  const off = phase === 'off';
  return (
    <View style={styles.stack}>
      <TextField
        {...rest}
        value={value}
        onChangeText={(text) => {
          speaking.current?.cancel();
          setNote(null);
          onChangeText?.(text);
        }}
        maxLength={maxLength}
        placeholder={phase === 'listening' ? 'Listening...' : placeholder}
        editable={editable}
        testID={testID}
        trailing={
          <Unread>
            {phase === 'listening' ? <Animated.View style={[styles.ring, ring]} /> : null}
            <IconButton
              icon={phase === 'listening' ? 'square' : 'mic'}
              size="sm"
              variant={off ? 'ghost' : 'primary'}
              disabled={!editable}
              accessibilityLabel={off ? 'Speak instead of typing' : 'Stop listening'}
              onPress={off ? listen : finish}
              testID={`${testID}-mic`}
            />
          </Unread>
        }
      />
      {note ? (
        <HStack gap="sm">
          <Text
            variant="caption"
            tone="muted"
            style={styles.note}
            accessibilityLiveRegion="polite"
            testID={`${testID}-note`}
          >
            {textOf(note)}
          </Text>
          {note.kind === 'pack' ? (
            <Button
              label="Download"
              size="sm"
              variant="secondary"
              onPress={() => void download(note.lang)}
              testID={`${testID}-get-pack`}
            />
          ) : note.kind === 'refused' && note.forGood && Platform.OS !== 'web' ? (
            <Button
              label="Open settings"
              size="sm"
              variant="secondary"
              onPress={() => void Linking.openSettings()}
              testID={`${testID}-settings`}
            />
          ) : null}
        </HStack>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  stack: { gap: theme.space.xs },
  // Behind the button, and as wide as your voice is loud.
  ring: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentMuted,
  },
  note: { flex: 1 },
}));
