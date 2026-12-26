import * as Linking from 'expo-linking';
import { useState } from 'react';
import { AI_SERVICE_NAMES, type AiKeySource, type AiProvider } from '@manaclaude/shared';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { Button } from '../../../design/components/Button';
import { TextField } from '../../../design/components/Controls';
import { Form } from '../../../design/components/Form';
import { HStack } from '../../../design/components/Layout';
import { Private } from '../../../design/components/Private';
import { SheetActions, SheetConfirm } from '../../../design/components/SheetActions';
import { Text } from '../../../design/components/Text';
import { haptic } from '../../../design/haptics';
import { errorText, isSuperseded } from '../../../data/backend/client';
import { removeAiKey, saveAiKey } from './aiApi';

/** Where a key comes from. A subscription to the chat app doesn't pay for it. */
const HELP: Partial<Record<AiProvider, { how: string; page?: string; url?: string }>> = {
  anthropic: {
    how: "Make a key in Anthropic's console and paste it here. What it's used for is billed there, apart from a Claude subscription.",
    page: "Open Anthropic's console",
    url: 'https://platform.claude.com/keys/api-keys',
  },
  openai: {
    how: "Make a key on OpenAI's platform page and paste it here. What it's used for is billed there, apart from a ChatGPT subscription. To use that in its place, close this and pick Your plan.",
    page: "Open OpenAI's platform page",
    url: 'https://platform.openai.com/api-keys',
  },
  gemini_paid: {
    how: 'Make a key in Google AI Studio and paste it here. Use one with billing turned on: on the free plan, people at Google may read what is sent.',
    page: 'Open Google AI Studio',
    url: 'https://aistudio.google.com/apikey',
  },
  openai_compatible: {
    how: "For a service that answers the same requests as OpenAI's chat completions, such as OpenRouter. It gives you both the address and the key.",
  },
};

/**
 * Takes the key of an AI service. The backend tries it on the service before
 * keeping it, so one that was copied wrong is told here and now. It isn't kept
 * on this device, and never comes back from the backend.
 */
export function KeySheet({
  provider,
  source,
  visible,
  onClose,
}: {
  provider: AiProvider;
  /** Where the key in use is, when there is one. */
  source: AiKeySource | undefined;
  visible: boolean;
  onClose: () => void;
}) {
  const [key, setKey] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other = provider === 'openai_compatible';
  const help = HELP[provider];
  const url = help?.url;

  const close = () => {
    setKey('');
    setError(null);
    setRemoving(false);
    onClose();
  };
  const run = async (call: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await call();
      haptic('confirm');
      close();
    } catch (e) {
      if (isSuperseded(e)) return close();
      haptic('reject');
      setRemoving(false);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (other && !address.trim()) return setError('Paste the address of the service too.');
    if (!key.trim()) return setError('Paste the key first.');
    void run(() =>
      saveAiKey(provider, { key: key.trim(), ...(other ? { address: address.trim() } : {}) }),
    );
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={other ? 'Address and key' : `Key for ${AI_SERVICE_NAMES[provider]}`}
      testID="ai-key-sheet"
      footer={
        removing ? (
          <SheetConfirm
            question="Remove this key? The backend forgets it. It stays valid at its service until you delete it there."
            label="Remove"
            loading={busy}
            onConfirm={() => void run(() => removeAiKey(provider))}
            onKeep={() => setRemoving(false)}
            testID="ai-key-remove-confirm"
          />
        ) : (
          <SheetActions
            note={
              error ? (
                <Text variant="caption" tone="danger" testID="ai-key-error">
                  {error}
                </Text>
              ) : null
            }
            aside={
              source === 'app' ? (
                <Button
                  label="Remove"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => setRemoving(true)}
                  testID="ai-key-remove"
                />
              ) : undefined
            }
          >
            <Button label="Save" fullWidth loading={busy} onPress={save} testID="ai-key-save" />
          </SheetActions>
        )
      }
    >
      <Private>
        <Form>
          <Text variant="body" tone="muted">
            {help?.how}
          </Text>
          {url ? (
            <HStack>
              <Button
                label={help.page!}
                size="sm"
                variant="secondary"
                onPress={() => void Linking.openURL(url).catch(() => {})}
                yours
                testID="ai-key-page"
              />
            </HStack>
          ) : null}
          {other ? (
            <TextField
              label="Address"
              value={address}
              onChangeText={setAddress}
              placeholder="https://openrouter.ai/api/v1"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              testID="ai-key-address"
            />
          ) : null}
          <TextField
            label="Key"
            value={key}
            onChangeText={setKey}
            placeholder={source ? 'Paste another to replace the one in use' : 'Paste it here'}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            secureTextEntry
            onSubmitEditing={save}
            testID="ai-key-value"
          />
          <Text variant="caption" tone="muted">
            {source === 'backend'
              ? 'The key in use was set on your backend. One you save here is used in its place.'
              : 'Your backend tries it, then keeps it encrypted. Nobody can read it back, and it is not kept on this device.'}
          </Text>
        </Form>
      </Private>
    </BottomSheet>
  );
}
