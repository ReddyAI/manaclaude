import { useEffect, useState } from 'react';
import { AI_PROVIDERS, AI_SERVICE_NAMES, type AiProvider } from '@manaclaude/shared';
import { Icon } from '../../../design/components/Icon';
import { ListRow } from '../../../design/components/ListRow';
import { SegmentedControl, Switch } from '../../../design/components/Controls';
import { haptic } from '../../../design/haptics';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { AiJobsSheet } from '../../ask/AiJobsSheet';
import { NeedsBackend } from '../../backend/NeedsBackend';
import { aiStatusStore } from '../../ask/aiStatus';
import { goTo } from '../../../navigation/navigate';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { chatGptWay, isChatGpt } from '../ai/choice';
import { ServiceSettings } from '../ai/ServiceSettings';
import { SettingSpot } from '../find/SettingSpot';
import { settingOf } from '../find/settingsIndex';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/** One row for ChatGPT, whether a plan or a key pays for it. */
const SERVICES = AI_PROVIDERS.filter((p) => p !== 'chatgpt_plan');
type Service = (typeof SERVICES)[number];

/** Who is behind each service, and what it needs before it answers. */
const ABOUT: Record<Service, { by: string; needs?: string }> = {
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
  const about = (p: Service): string => {
    const { by, needs } = ABOUT[p];
    if (!needs) return by;
    if (p === 'openai' && status?.configured.chatgpt_plan) return `${by}, your plan is linked`;
    if (status?.configured[p]) return `${by}, key saved`;
    return `${by}, ${p === 'openai' && status?.plan !== undefined ? 'needs your plan or a key' : needs}`;
  };
  const use = (aiProvider: AiProvider) => {
    haptic('selection');
    updateSettings({ aiProvider });
  };

  return (
    <>
      {backendReady ? null : (
        <NeedsBackend
          why="Every AI here answers through your backend, and Passbook isn't connected to one on this device. Enter its address and token first. Then you can pick an AI, and connect Claude or another assistant."
          testID="ai-no-backend"
        />
      )}
      <SettingsGroup title="AI">
        <SettingsRow
          id="ai"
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
            <SettingSpot id="askAi">
              <ListRow
                title={settingOf('askAi').name}
                subtitle={settingOf('askAi').help}
                leading={<Icon name="bot" tone="accent" />}
                onPress={() => goTo('/ask')}
                showChevron
                testID="settings-ask"
              />
            </SettingSpot>
            <SettingSpot id="aiJobs">
              <ListRow
                title={settingOf('aiJobs').name}
                subtitle={settingOf('aiJobs').help}
                leading={<Icon name="sparkles" tone="accent" />}
                onPress={() => setJobsOpen(true)}
                showChevron
                testID="settings-ai-jobs"
              />
            </SettingSpot>
          </>
        ) : null}
      </SettingsGroup>
      <AiJobsSheet visible={jobsOpen} onClose={() => setJobsOpen(false)} />
      {settings.aiEnabled ? (
        <SettingSpot id="aiService">
          <SettingsGroup title="Which AI">
            {SERVICES.map((p) => {
              const chosen =
                backendReady && (provider === p || (p === 'openai' && isChatGpt(provider)));
              return (
                <ListRow
                  key={p}
                  title={AI_SERVICE_NAMES[p]}
                  subtitle={about(p)}
                  onPress={
                    backendReady
                      ? () => use(chosen ? provider : p === 'openai' ? chatGptWay(status) : p)
                      : undefined
                  }
                  dimmed={!backendReady}
                  chosen={chosen}
                  testID={`ai-service-${p}`}
                />
              );
            })}
          </SettingsGroup>
        </SettingSpot>
      ) : null}
      {settings.aiEnabled && backendReady ? (
        <SettingsGroup title={AI_SERVICE_NAMES[provider]}>
          {isChatGpt(provider) && status?.plan !== undefined ? (
            <SettingsRow
              id="aiPaidBy"
              below
              control={
                <SegmentedControl
                  accessibilityLabel="Paid by"
                  value={provider}
                  onChange={(aiProvider) => updateSettings({ aiProvider })}
                  options={[
                    { value: 'chatgpt_plan', label: 'Your plan' },
                    { value: 'openai', label: 'API key' },
                  ]}
                />
              }
            />
          ) : null}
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
