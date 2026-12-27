import { useEffect, useRef, useState } from 'react';
import {
  THINKING_NAMES,
  type AiProvider,
  type AiStatusResponse,
  type AiTrouble,
  type AiTryRequest,
} from '@manaclaude/shared';
import { Button } from '../../../design/components/Button';
import { VStack } from '../../../design/components/Layout';
import { useOpened } from '../../../design/useOpened';
import { haptic } from '../../../design/haptics';
import { errorText, isSuperseded } from '../../../data/backend/client';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { ManageUsage, troubleOf } from '../../ask/ManageUsage';
import { DetailRow } from '../../transactions/DetailRow';
import { SettingSpot } from '../find/SettingSpot';
import { SettingsRow } from '../SettingsRow';
import { aiModelStores, tryAi } from './aiApi';
import { pickedFor, tryText, withChoice } from './choice';
import { KeySheet } from './KeySheet';
import { ModelSheet } from './ModelSheet';
import { PlanSheet } from './PlanSheet';
import { ThinkingSheet } from './ThinkingSheet';

type Sheet = 'access' | 'model' | 'thinking';

/** The key or plan, model and thinking of the service in use, and a way to try them. Give it the service as `key`. */
export function ServiceSettings({
  provider,
  status,
}: {
  provider: AiProvider;
  status: AiStatusResponse;
}) {
  const settings = useSettings();
  const offers = aiModelStores[provider];
  const { value: offer, error } = offers.use();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const accessSeen = useOpened(sheet === 'access');
  const modelSeen = useOpened(sheet === 'model');
  const thinkingSeen = useOpened(sheet === 'thinking');
  const ours = provider !== 'workers_ai';
  const source = status.keys?.[provider];
  const onPlan = provider === 'chatgpt_plan';
  const plan = status.plan ?? null;

  const canList = ours ? Boolean(source) : status.configured[provider];
  // A backend from before Cloudflare's models could be picked has an empty list of them.
  const canPick = canList && (ours || Boolean(offer?.models.length));

  useEffect(() => {
    if (canList) void offers.load();
  }, [canList, offers]);

  const { model, levels, thinking } = pickedFor(settings, provider, offer);
  const choice = settings.aiChoices?.[provider];
  const pick = (change: Parameters<typeof withChoice>[2]) => {
    haptic('selection');
    setResult(null);
    updateSettings(withChoice(settings, provider, change));
  };
  const close = () => setSheet(null);

  return (
    <>
      {onPlan ? (
        <SettingSpot id="aiAccess">
          <DetailRow
            label="Plan"
            value={plan && !plan.ended ? (plan.account ?? 'Linked') : null}
            empty={plan ? 'Ended. Link it again' : 'Link yours'}
            onPress={() => setSheet('access')}
            testID="ai-plan"
          />
        </SettingSpot>
      ) : ours ? (
        <SettingSpot id="aiAccess">
          <DetailRow
            label={provider === 'openai_compatible' ? 'Address and key' : 'Key'}
            value={source === 'app' ? 'Saved' : source === 'backend' ? 'Set on your backend' : null}
            empty="Add yours"
            onPress={() => setSheet('access')}
            testID="ai-key"
          />
        </SettingSpot>
      ) : null}
      {canPick ? (
        <>
          <SettingSpot id="aiModel">
            <DetailRow
              label="Model"
              value={model?.name ?? (error || offer ? null : 'Loading')}
              empty="Pick one"
              onPress={() => setSheet('model')}
              testID="ai-model"
            />
          </SettingSpot>
          {ours || levels.length ? (
            <SettingSpot id="aiThinking">
              <DetailRow
                label="Thinking"
                value={thinking ? THINKING_NAMES[thinking] : 'Up to the service'}
                onPress={() => setSheet('thinking')}
                testID="ai-thinking"
              />
            </SettingSpot>
          ) : null}
        </>
      ) : null}
      {status.configured[provider] ? (
        <TryOut
          ask={{
            provider,
            ...choice,
            // One that was picked for another model says nothing about this one.
            ...(thinking || offer ? { thinking: thinking ?? undefined } : {}),
          }}
          result={result}
          onResult={setResult}
        />
      ) : null}
      {provider === 'anthropic' ? (
        <SettingsRow id="claudePlan" control={null} testID="ai-claude-plan" />
      ) : null}
      {accessSeen && onPlan ? (
        <PlanSheet plan={plan} visible={sheet === 'access'} onClose={close} />
      ) : accessSeen ? (
        <KeySheet
          provider={provider}
          source={source}
          visible={sheet === 'access'}
          onClose={close}
        />
      ) : null}
      {modelSeen ? (
        <ModelSheet
          offer={offer}
          error={error}
          provider={provider}
          picked={choice?.model}
          visible={sheet === 'model'}
          onPick={(id) => pick({ model: id })}
          onClose={close}
        />
      ) : null}
      {thinkingSeen ? (
        <ThinkingSheet
          levels={levels}
          picked={thinking}
          canLeave={provider === 'openai_compatible'}
          visible={sheet === 'thinking'}
          onPick={(level) => pick({ thinking: level })}
          onClose={close}
        />
      ) : null}
    </>
  );
}

type Result = { text: string; failed: boolean; trouble?: AiTrouble };

/** Shows how long the picked model takes, and whether it can work a page, before you rely on it. */
function TryOut({
  ask,
  result,
  onResult,
}: {
  ask: AiTryRequest;
  result: Result | null;
  onResult: (result: Result | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const slow = ask.thinking === 'xhigh' || ask.thinking === 'max';
  const run = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    onResult(null);
    try {
      const got = await tryAi(ask);
      const failed = !got.passed || got.answers === false;
      haptic(failed ? 'reject' : 'confirm');
      onResult({ text: tryText(ask, got), failed });
    } catch (e) {
      if (!isSuperseded(e)) {
        haptic('reject');
        onResult({ text: errorText(e), failed: true, trouble: troubleOf(e) });
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      id="aiTry"
      label="Try it"
      description={
        busy
          ? slow
            ? 'Asking it now. With this much thinking it can take minutes.'
            : 'Asking it now.'
          : (result?.text ??
            'Asks it a question and gives it a practice page, to see how fast it is, whether it answers and whether it can press buttons.')
      }
      tone={result?.failed && !busy ? 'danger' : 'muted'}
      control={
        <VStack gap="sm" align="flex-end">
          {result?.trouble === 'plan_limit' && !busy ? <ManageUsage /> : null}
          <Button
            label="Try"
            size="sm"
            variant="secondary"
            loading={busy}
            onPress={() => void run()}
            testID="ai-try"
          />
        </VStack>
      }
      testID="ai-try-result"
    />
  );
}
