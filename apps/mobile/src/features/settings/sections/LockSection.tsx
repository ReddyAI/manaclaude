import { useEffect, useState } from 'react';
import { SegmentedControl, Switch } from '../../../design/components/Controls';
import { ListRow } from '../../../design/components/ListRow';
import { Section } from '../../../design/components/Section';
import { Text } from '../../../design/components/Text';
import {
  AFTER,
  changeLock,
  confirmOwner,
  turnLockOff,
  useLock,
  type After,
  type LockState,
} from '../../lock/lock';
import { hasFinger, lockPhone } from '../../lock/phone';
import { PinSheet } from '../../lock/PinSheet';
import { SettingSpot } from '../find/SettingSpot';
import { settingOf } from '../find/settingsIndex';
import { SettingsRow } from '../SettingsRow';

/** What the row in Settings says about it. */
export const lockSummary = ({ on, finger }: LockState): string =>
  on ? (finger ? 'Fingerprint or PIN' : 'PIN') : 'Off';

const AFTER_LABEL: Record<After, string> = { 0: 'At once', 60: '1 minute', 300: '5 minutes' };

/** The fingerprint and the PIN that open Passbook. */
export function LockSection() {
  const lock = useLock();
  const [choosing, setChoosing] = useState(false);
  const [fingerThere, setFingerThere] = useState(true);
  useEffect(() => {
    void hasFinger().then(setFingerThere);
  }, []);

  if (!lockPhone())
    return (
      <Section padded>
        <Text variant="body" tone="muted">
          The lock is in the Android app. In a browser, whoever can open your computer can open
          Passbook, so lock the computer itself.
        </Text>
      </Section>
    );

  /** What would let somebody else in asks for the finger or the PIN first. */
  const afterAsking = (change: () => unknown) => async () => {
    if (await confirmOwner()) change();
  };
  return (
    <>
      <Section
        foot={
          lock.on
            ? 'Passbook also hides itself in the list of recent apps. The PIN is kept scrambled in the secure storage of this phone and is never sent anywhere.'
            : undefined
        }
      >
        <SettingsRow
          id="lock"
          control={
            <Switch
              value={lock.on}
              onValueChange={(on) => {
                if (on) setChoosing(true);
                else void afterAsking(turnLockOff)();
              }}
              accessibilityLabel="Lock Passbook"
              testID="switch-lock"
            />
          }
        />
        {lock.on ? (
          <>
            <SettingsRow
              id="finger"
              description={
                fingerThere
                  ? "Every finger set up on this phone opens Passbook, because Android doesn't say which one it was. After one is added, it asks for the PIN once."
                  : "None is set up on this phone. Add one in the phone's settings first."
              }
              control={
                <Switch
                  value={lock.finger && fingerThere}
                  disabled={!fingerThere}
                  onValueChange={(finger) => void afterAsking(() => changeLock({ finger }))()}
                  accessibilityLabel="Fingerprint"
                  testID="switch-finger"
                />
              }
            />
            <SettingsRow
              id="lockAfter"
              below
              control={
                <SegmentedControl
                  accessibilityLabel="Ask again"
                  value={String(lock.after)}
                  onChange={(after) => void changeLock({ after: Number(after) as After })}
                  options={AFTER.map((a) => ({ value: String(a), label: AFTER_LABEL[a] }))}
                />
              }
            />
            <SettingSpot id="lockPin">
              <ListRow
                title={settingOf('lockPin').name}
                onPress={() => void afterAsking(() => setChoosing(true))()}
                showChevron
                testID="lock-change-pin"
              />
            </SettingSpot>
          </>
        ) : null}
      </Section>
      <PinSheet visible={choosing} onClose={() => setChoosing(false)} />
    </>
  );
}
