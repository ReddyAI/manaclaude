import { useEffect, useState } from 'react';
import { AI_PROVIDERS, AI_SERVICE_NAMES, type AiProvider } from '@manaclaude/shared';
import { Icon } from '../../../design/components/Icon';
import { ListRow } from '../../../design/components/ListRow';
import { Switch } from '../../../design/components/Controls';
import { haptic } from '../../../design/haptics';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { AiJobsSheet } from '../../ask/AiJobsSheet';
import { aiStatusStore } from '../../ask/aiStatus';
import { goTo } from '../../../navigation/navigate';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { ServiceSettings } from '../ai/ServiceSettings';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/** Who is behind each service, and what it needs before it answers. */
const ABOUT: Record<AiProvider, { by: string; needs?: string }> = {
  workers_ai: { by: 'Free on your own account, up to a limit each day' },
  anthropic: { by: 'By Anthropic', needs: 'needs your key' },
  openai: { by: 'By OpenAI', needs: 'needs your key' },
  gemini_paid: { by: 'By Google', needs: 'needs a paid key' },
  openai_compatible: { by: 'One that works like OpenAI', needs: 'needs its address and key' },
};

/** The AI switch, and which AI answers: its key, its model and how hard it thinks. */
export function AiSection() {
  const settings = useSettings();
  const config = useBackendConfig();
  const backendReady = isBackendReady(config);
  const { value: status, error } = aiStatusStore.use();
  const [jobsOpen, setJobsOpen] = useState(false);
  const provider = settings.aiProvider;

  useEffect(() => {
    if (backendReady) void aiStatusStore.load();
  }, [backendReady, config.scope]);

  /** A backend from before keys could be saved in the app doesn't say where they are. */
  const older = status !== null && !status.keys;
  const about = (p: AiProvider): string => {
    const { by, needs } = ABOUT[p];
    if (!needs) return by;
    return `${by}, ${status?.configured[p] ? 'key saved' : needs}`;
  };

  return (
    <>
      <SettingsGroup title="AI">
        <SettingsRow
          label="AI features"
          description={
            settings.aiEnabled
              ? 'One switch for every AI call: what you ask, categorizing, receipts, statements, recaps'
              : 'Off: nothing is sent to any AI. Rules and your past corrections still categorize, and recaps use plain numbers.'
          }
          control={
            <Switch
              value={settings.aiEnabled}
              onValueChange={(aiEnabled) => updateSettings({ aiEnabled })}
              accessibilityLabel="AI features"
              testID="switch-ai"
            />
          }
        />
        {backendReady ? (
          <>
            <ListRow
              title="Ask AI"
              subtitle="Ask about your money and see today's AI use"
              leading={<Icon name="bot" tone="accent" />}
              onPress={() => goTo('/ask')}
              showChevron
              testID="settings-ask"
            />
            <ListRow
              title="Run AI jobs now"
              subtitle="Categorizing, merchant names, bills, alerts and recaps, without waiting for tonight"
              leading={<Icon name="sparkles" tone="accent" />}
              onPress={() => setJobsOpen(true)}
              showChevron
              testID="settings-ai-jobs"
            />
          </>
        ) : null}
      </SettingsGroup>
      <AiJobsSheet visible={jobsOpen} onClose={() => setJobsOpen(false)} />
      {settings.aiEnabled ? (
        <SettingsGroup title="Which AI">
          {AI_PROVIDERS.map((p) => (
            <ListRow
              key={p}
              title={AI_SERVICE_NAMES[p]}
              subtitle={about(p)}
              onPress={() => {
                haptic('selection');
                updateSettings({ aiProvider: p });
              }}
              chosen={provider === p}
              testID={`ai-service-${p}`}
            />
          ))}
        </SettingsGroup>
      ) : null}
      {settings.aiEnabled && backendReady ? (
        <SettingsGroup title={AI_SERVICE_NAMES[provider]}>
          {status && !older ? (
            <ServiceSettings key={provider} provider={provider} status={status} />
          ) : (
            <SettingsRow
              label={older ? 'Needs a newer backend' : error ? 'Not loaded' : 'Loading'}
              description={
                older
                  ? `Its model, thinking and key can be set here once your backend is updated. ${
                      status.configured[provider]
                        ? 'Until then it uses what was set when it was released.'
                        : 'The backend you have has no key for it.'
                    }`
                  : (error ?? 'Asking your backend what is set up.')
              }
              control={null}
            />
          )}
        </SettingsGroup>
      ) : null}
    </>
  );
}
