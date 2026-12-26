import { formatShortDate } from '@manaclaude/shared';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Button } from '../../design/components/Button';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { openOutside } from '../../navigation/outside';
import { ConnectClaudeSheet } from './ConnectClaudeSheet';
import { assistantsStore, claudeIn } from './connected';
import { copyText } from './copy';

/** Without it, Claude may look on the web for what is in your own accounts. */
const WHERE = 'Use my Passbook connector for this.';

/** A new chat with the text filled in. The phone's own app may open an empty one. */
const newChat = (text: string) => `https://claude.ai/new?q=${encodeURIComponent(text)}`;
const onPhone = Platform.OS !== 'web';
/** Longer than this nobody waits to hear whether Claude is connected. */
const LOOK_MS = 3_000;

/**
 * Hands a question, or something to do, to Claude itself. Anthropic doesn't
 * let another app answer on a Claude plan, but Claude does: with Passbook
 * connected to it, it looks things up here and saves what you ask for. When
 * the backend never let Claude in, the steps to connect it come first.
 */
export function AskClaude({
  text,
  check,
  onAsked,
  brief = false,
  testID,
}: {
  text: string;
  /** False keeps it here, because something is missing. */
  check?: () => boolean;
  onAsked?: () => void;
  /** Where there is little room. The Ask page has the whole explanation. */
  brief?: boolean;
  testID: string;
}) {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { value: known } = assistantsStore.use();
  const [looking, setLooking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [failed, setFailed] = useState(false);
  const claude = known && claudeIn(known);

  useEffect(() => {
    if (ready) void assistantsStore.load();
  }, [ready, config.scope]);

  const ask = async () => {
    if (check && !check()) return;
    // A browser opens a tab only right at the press, so there it goes by what is known by then.
    if (onPhone && ready && !claude) {
      setLooking(true);
      await new Promise<void>((resolve) => {
        const enough = setTimeout(resolve, LOOK_MS);
        void assistantsStore.load().finally(() => {
          clearTimeout(enough);
          resolve();
        });
      });
      setLooking(false);
    }
    // Not knowing is no reason to stop.
    const now = assistantsStore.get().value;
    if (now && !claudeIn(now)) setConnecting(true);
    else await open();
  };
  const open = async () => {
    setConnecting(false);
    const all = `${text.trim()}\n\n${WHERE}`;
    // A browser opens a tab only right at the press, and fills the text in by itself.
    if (onPhone) await copyText(all);
    const opened = await openOutside(newChat(all));
    setFailed(!opened);
    if (opened) onAsked?.();
  };
  const paste = onPhone ? " It's copied too: paste it if Claude opens empty." : '';
  const button = (
    <Button
      label="Ask Claude"
      icon="external-link"
      variant="secondary"
      size={brief ? 'sm' : 'md'}
      fullWidth={!brief}
      yours
      accessibilityLabel="Ask Claude, in its own app"
      loading={looking}
      onPress={() => void ask()}
      testID={testID}
    />
  );
  const note = (
    <Text variant="caption" tone={failed ? 'danger' : 'muted'} testID={`${testID}-note`}>
      {failed
        ? 'Claude could not be opened here. Go to claude.ai and ask it there.'
        : brief
          ? `Opens Claude, on your Claude plan.${paste}`
          : `Opens Claude, which answers on your Claude plan.${
              claude?.connectedAt
                ? ` You allowed it into Passbook on ${formatShortDate(claude.connectedAt.slice(0, 10))}.`
                : ' Connect Passbook to it first, in Settings, AI.'
            }${paste}`}
    </Text>
  );
  const sheet = (
    <ConnectClaudeSheet
      visible={connecting}
      onClose={() => setConnecting(false)}
      onAsk={() => void open()}
    />
  );
  return brief ? (
    <HStack gap="sm">
      {button}
      <VStack flex={1}>{note}</VStack>
      {sheet}
    </HStack>
  ) : (
    <VStack gap="xs">
      {button}
      {note}
      {sheet}
    </VStack>
  );
}
