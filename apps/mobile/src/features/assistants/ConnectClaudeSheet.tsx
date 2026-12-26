import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { SheetActions } from '../../design/components/SheetActions';
import { Steps } from '../../design/components/Steps';
import { Text } from '../../design/components/Text';
import { useBackendConfig } from '../../data/backend/config';
import { openOutside } from '../../navigation/outside';
import { assistantsStore, claudeIn } from './connected';
import { CopyRow } from './CopyRow';
import { mcpServerUrl } from './mcpClient';

/** Where Claude keeps its connectors (Customize, Connectors). */
const CLAUDE_CONNECTORS = 'https://claude.ai/customize/connectors';

/**
 * In place of Claude, when your backend never let it in: how to connect it.
 * Coming back from Claude looks again, so the button to go on with is there.
 */
export function ConnectClaudeSheet({
  visible,
  onClose,
  onAsk,
}: {
  visible: boolean;
  onClose: () => void;
  /** Opens Claude with the question, connected or not. */
  onAsk: () => void;
}) {
  const config = useBackendConfig();
  const { value, loading, error } = assistantsStore.use();
  const [opened, setOpened] = useState<boolean | null>(null);
  const [looked, setLooked] = useState(false);
  const isIn = value !== null && claudeIn(value) !== null;

  useEffect(() => {
    if (!visible) return undefined;
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'active') void assistantsStore.load();
    });
    return () => watch.remove();
  }, [visible]);

  const close = () => {
    setLooked(false);
    setOpened(null);
    onClose();
  };
  const look = async () => {
    await assistantsStore.load();
    setLooked(true);
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={isIn ? 'Claude is connected' : 'Connect Claude first'}
      testID="connect-claude"
      footer={
        isIn ? (
          <SheetActions>
            <Button
              label="Ask Claude"
              icon="external-link"
              fullWidth
              yours
              onPress={onAsk}
              testID="connect-claude-go"
            />
          </SheetActions>
        ) : (
          <SheetActions
            note={
              looked && !loading ? (
                <Text variant="caption" tone="danger" testID="connect-claude-not-yet">
                  {error ?? "Claude hasn't been allowed in yet."}
                </Text>
              ) : null
            }
            aside={
              <Button
                label="Open it anyway"
                variant="secondary"
                yours
                onPress={onAsk}
                testID="connect-claude-anyway"
              />
            }
          >
            <Button
              label="I've done it"
              fullWidth
              loading={loading}
              onPress={() => void look()}
              testID="connect-claude-look"
            />
          </SheetActions>
        )
      }
    >
      {isIn ? (
        <Text variant="body" tone="muted">
          Your question goes along when you open it.
        </Text>
      ) : (
        <VStack gap="lg">
          <Text variant="body" tone="muted">
            Passbook hasn&apos;t let Claude in, so it would answer without your accounts. This is
            done once.
          </Text>
          <Steps
            steps={[
              {
                text: 'In Claude, open Customize, Connectors, and press Add custom connector.',
                below: (
                  <VStack gap="xs" align="flex-start">
                    <Button
                      label="Open it in Claude"
                      icon="external-link"
                      size="sm"
                      variant="secondary"
                      yours
                      onPress={() => void openOutside(CLAUDE_CONNECTORS).then(setOpened)}
                      testID="connect-claude-open"
                    />
                    {opened === false ? (
                      <Text variant="caption" tone="danger">
                        Claude could not be opened here. Go to claude.ai.
                      </Text>
                    ) : null}
                  </VStack>
                ),
              },
              {
                text: 'Name it Passbook, paste this address and press Add.',
                below: (
                  <CopyRow
                    label="Server address"
                    value={mcpServerUrl(config.url)}
                    titled
                    testID="connect-claude-url"
                  />
                ),
              },
              'Press Connect. A Passbook page opens: type your owner password and press Allow.',
            ]}
          />
        </VStack>
      )}
    </BottomSheet>
  );
}
