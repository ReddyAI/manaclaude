import { useEffect, useState } from 'react';
import { formatShortDate, type Device } from '@manaclaude/shared';
import { Button } from '../../../design/components/Button';
import { Switch } from '../../../design/components/Controls';
import { ListRow } from '../../../design/components/ListRow';
import { Section } from '../../../design/components/Section';
import { Text } from '../../../design/components/Text';
import { errorText, isSuperseded } from '../../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { timeAgo } from '../../accounts/health';
import { NeedsBackend } from '../../backend/NeedsBackend';
import { confirmOwner } from '../../lock/lock';
import { startSetup, twoStep } from '../../two-step/twoStepApi';
import { TwoStepSheet, type TwoStepAsk } from '../../two-step/TwoStepSheet';
import { SettingSpot } from '../find/SettingSpot';
import { settingOf } from '../find/settingsIndex';
import { SettingsRow } from '../SettingsRow';

/** What the row in Settings says about it. */
export function twoStepSummary({ value }: ReturnType<typeof twoStep.get>): string {
  if (value === null || value === 'old') return 'A code for every new phone or browser';
  if (!value.on) return 'Off';
  const n = value.devices.length;
  return `On, ${n} ${n === 1 ? 'device' : 'devices'}`;
}

const day = (iso: string) => formatShortDate(iso.slice(0, 10));

/** A second step where a new phone, browser or AI assistant connects. */
export function TwoStepSection() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { value, loading, error } = twoStep.use();
  const [asked, setAsked] = useState<TwoStepAsk | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (ready) void twoStep.load();
  }, [ready, config.scope]);

  if (!ready)
    return (
      <NeedsBackend why="Two-step sign-in guards the way to your own backend, where your data is." />
    );
  if (value === 'old')
    return (
      <Section padded>
        <Text variant="body" tone="muted" testID="two-step-older">
          Your backend needs an update first. After it, a new phone or browser can ask for a code
          from an authenticator app.
        </Text>
      </Section>
    );

  const on = value?.on ?? false;
  const start = async () => {
    setStarting(true);
    setProblem(null);
    try {
      if (await confirmOwner()) setAsked({ kind: 'setup', setup: await startSetup() });
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setStarting(false);
    }
  };
  return (
    <>
      <Section
        foot={
          on
            ? 'Opening Passbook asks for no code, only connecting does. Claude, Perplexity and other assistants are asked for one on the page with your owner password.'
            : "Your backend's address and API token then open nothing by themselves. You need an authenticator app, such as Google Authenticator or Microsoft Authenticator."
        }
      >
        <SettingsRow
          id="twoStep"
          description={
            problem ??
            error ??
            (value?.since ? `On since ${day(value.since)}` : settingOf('twoStep').help)
          }
          tone={(problem ?? error) ? 'danger' : 'muted'}
          testID="two-step-note"
          control={
            <Switch
              value={on}
              disabled={value === null || starting || loading}
              onValueChange={(next) => (next ? void start() : setAsked({ kind: 'off' }))}
              accessibilityLabel={settingOf('twoStep').name}
              testID="switch-two-step"
            />
          }
        />
      </Section>
      {on ? (
        <>
          <SettingSpot id="devices">
            <Section title={settingOf('devices').name} testID="two-step-devices">
              {value!.devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  onSignOut={() => setAsked({ kind: 'signOut', device })}
                />
              ))}
            </Section>
          </SettingSpot>
          <Section>
            <SettingsRow
              id="backupCodes"
              description={`${value!.backupCodesLeft} of 10 left. Each one gets you in once when your authenticator app isn't there.`}
              tone={value!.backupCodesLeft < 3 ? 'danger' : 'muted'}
              testID="two-step-codes-left"
              control={
                <Button
                  label="Make new ones"
                  size="sm"
                  variant="secondary"
                  yours
                  onPress={() => setAsked({ kind: 'codes' })}
                  testID="two-step-new-codes"
                />
              }
            />
          </Section>
        </>
      ) : null}
      <TwoStepSheet asked={asked} onClose={() => setAsked(null)} />
    </>
  );
}

function DeviceRow({ device, onSignOut }: { device: Device; onSignOut: () => void }) {
  const since = `connected ${day(device.connectedAt)}`;
  return (
    <ListRow
      title={device.name}
      subtitle={
        device.current ? `This one, ${since}` : `Used ${timeAgo(device.lastUsedAt)}, ${since}`
      }
      trailing={
        device.current ? undefined : (
          <Button
            label="Sign out"
            accessibilityLabel={`Sign out ${device.name}`}
            size="sm"
            variant="ghost"
            yours
            onPress={onSignOut}
            testID={`two-step-out-${device.id}`}
          />
        )
      }
      testID={`two-step-device-${device.id}`}
    />
  );
}
