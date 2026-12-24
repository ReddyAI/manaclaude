import { useState } from 'react';
import type { AiProvider } from '@manaclaude/shared';
import { Icon } from '../../../design/components/Icon';
import { ListRow } from '../../../design/components/ListRow';
import { Switch } from '../../../design/components/Controls';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { AiJobsSheet } from '../../ask/AiJobsSheet';
import { goTo } from '../../../navigation/navigate';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

const PROVIDERS: { value: AiProvider; label: string; note: string }[] = [
  {
    value: 'workers_ai',
    label: 'Workers AI',
    note: 'Free daily allowance on your Cloudflare account',
  },
  {
    value: 'anthropic',
    label: 'Anthropic',
    note: 'Your own API key, stored as a secret on your backend',
  },
  {
    value: 'openai',
    label: 'OpenAI',
    note: 'Your own API key, stored as a secret on your backend',
  },
  {
    value: 'openai_compatible',
    label: 'OpenAI-compatible',
    note: 'Any compatible endpoint with your key',
  },
  {
    value: 'gemini_paid',
    label: 'Gemini (paid tier)',
    note: 'Paid keys only (GEMINI_API_KEY); the free tier allows human review',
  },
];

/** AI switch, provider and MCP write tools (session B owns this section). */
export function AiSection() {
  const settings = useSettings();
  const backendReady = isBackendReady(useBackendConfig());
  const [jobsOpen, setJobsOpen] = useState(false);
  return (
    <SettingsGroup title="AI">
      {backendReady ? (
        <ListRow
          title="Ask AI"
          subtitle="Ask about your money and see today's AI use"
          leading={<Icon name="bot" tone="accent" />}
          onPress={() => goTo('/ask')}
          showChevron
          testID="settings-ask"
        />
      ) : null}
      {backendReady ? (
        <ListRow
          title="Run AI jobs now"
          subtitle="Categorizing, merchant names, bills, alerts and recaps, without waiting for tonight"
          subtitleLines={2}
          leading={<Icon name="sparkles" tone="accent" />}
          onPress={() => setJobsOpen(true)}
          showChevron
          testID="settings-ai-jobs"
        />
      ) : null}
      <AiJobsSheet visible={jobsOpen} onClose={() => setJobsOpen(false)} />
      <SettingsRow
        label="AI features"
        description={
          settings.aiEnabled
            ? 'One switch for every AI call: categorizing, receipts, statements, recaps'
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
      {settings.aiEnabled
        ? PROVIDERS.map((p) => (
            <ListRow
              key={p.value}
              title={p.label}
              subtitle={p.note}
              subtitleLines={2}
              onPress={() => updateSettings({ aiProvider: p.value })}
              trailing={
                settings.aiProvider === p.value ? <Icon name="check" tone="accent" /> : null
              }
            />
          ))
        : null}
      <SettingsRow
        label="Let AI assistants make changes"
        description="MCP write tools (categorize, add cash, tag, link transfers). Read tools are always on. Your assistant asks before each change."
        control={
          <Switch
            value={settings.mcpWriteToolsEnabled}
            onValueChange={(mcpWriteToolsEnabled) => updateSettings({ mcpWriteToolsEnabled })}
            accessibilityLabel="MCP write tools"
          />
        }
      />
    </SettingsGroup>
  );
}
