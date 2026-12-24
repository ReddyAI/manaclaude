import { router } from 'expo-router';
import { IconButton } from '../../design/components/Button';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';

/** Ask AI, in Home's header. Shown only with a backend set, since the Worker answers. */
export function AskEntry() {
  const ready = isBackendReady(useBackendConfig());
  if (!ready) return null;
  return (
    <IconButton
      icon="bot"
      accessibilityLabel="Ask AI about your money"
      onPress={() => router.navigate('/ask')}
      testID="ask-entry"
    />
  );
}
