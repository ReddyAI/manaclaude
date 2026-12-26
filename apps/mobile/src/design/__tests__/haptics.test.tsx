import { fireEvent, render, screen } from '@testing-library/react-native';
import { requireOptionalNativeModule } from 'expo';
import type { Context } from 'react';
import * as Haptics from 'expo-haptics';
import { Platform, ScrollView, View } from 'react-native';
import { UnistylesRuntime } from 'react-native-unistyles';
import { Button, IconButton } from '../components/Button';
import { SegmentedControl, Switch } from '../components/Controls';
import { haptic, setHapticsEnabled, setVibrationChoice, tapWith } from '../haptics';
import { themes } from '../themes';
import { canPlay, usualVibration, VIBRATION_STRENGTHS, vibrationFor } from '../vibrations';

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(() => null),
}));

function setPlatform(os: 'android' | 'ios' | 'web') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

const abilities = { clicks: true, strokes: true, pulses: true };
const phone = {
  abilities: jest.fn(() => abilities),
  click: jest.fn(),
  strokes: jest.fn(),
  pulses: jest.fn(),
};
const played = () =>
  phone.click.mock.calls.length + phone.strokes.mock.calls.length + phone.pulses.mock.calls.length;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  phone.abilities.mockReturnValue(abilities);
  setHapticsEnabled(true);
  setVibrationChoice(null);
  jest.spyOn(UnistylesRuntime, 'getTheme').mockReturnValue(themes['midnight-dark'] as never);
});

describe('haptic() without patterns of our own', () => {
  it('uses performAndroidHapticsAsync on Android', () => {
    setPlatform('android');
    haptic('confirm');
    haptic('tick');
    haptic('toggleOn');
    haptic('toggleOff');
    haptic('reject');
    expect((Haptics.performAndroidHapticsAsync as jest.Mock).mock.calls.map((c) => c[0])).toEqual([
      Haptics.AndroidHaptics.Confirm,
      Haptics.AndroidHaptics.Segment_Tick,
      Haptics.AndroidHaptics.Toggle_On,
      Haptics.AndroidHaptics.Toggle_Off,
      Haptics.AndroidHaptics.Reject,
    ]);
  });

  it('uses impact and selection feedback on iOS', () => {
    setPlatform('ios');
    haptic('tick');
    haptic('tap');
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
  });

  it('does nothing when turned off in Settings or on web', () => {
    setPlatform('android');
    setHapticsEnabled(false);
    haptic('confirm');
    setHapticsEnabled(true);
    setPlatform('web');
    haptic('confirm');
    expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
  });

  it('skips scrub ticks in looks that turn them off', () => {
    setPlatform('android');
    jest.spyOn(UnistylesRuntime, 'getTheme').mockReturnValue(themes['compact-light'] as never);
    haptic('tick');
    haptic('confirm');
    expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledTimes(1);
  });
});

describe('our own vibrations on Android', () => {
  beforeEach(() => {
    setPlatform('android');
    jest.mocked(requireOptionalNativeModule).mockReturnValue(phone);
  });

  it('plays single strokes at full strength until something else is picked', () => {
    haptic('tap');
    expect(phone.strokes).toHaveBeenCalledWith([1], [1], [0]);
    haptic('confirm');
    expect(phone.strokes).toHaveBeenLastCalledWith([1, 1], [0.7, 1], [0, 80]);
    setVibrationChoice({ style: 'full', strength: 'medium' });
    haptic('reject');
    expect(phone.pulses).toHaveBeenLastCalledWith([28, 60, 40], [170, 0, 170]);
    setVibrationChoice({ style: 'phone', strength: 'strong' });
    haptic('tap');
    expect(phone.click).toHaveBeenLastCalledWith(5);
    expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
  });

  it('starts with the best version the motor has', () => {
    const only = (more: Partial<typeof abilities>) =>
      usualVibration({ clicks: false, strokes: false, pulses: false, ...more });
    expect(usualVibration(abilities)).toEqual({ style: 'crisp', strength: 'strong' });
    expect(only({ pulses: true, clicks: true }).style).toBe('full');
    expect(only({}).style).toBe('phone');
    expect(canPlay('crisp', { ...abilities, strokes: false })).toBe(false);
  });

  it('is never weaker when a stronger one is picked', () => {
    const push = (v: ReturnType<typeof vibrationFor>) =>
      'strokes' in v
        ? v.strokes.reduce((sum, [, part]) => sum + part, 0)
        : 'pulses' in v
          ? v.pulses.reduce((sum, [ms, level]) => sum + ms * level, 0)
          : ({ 2: 1, 0: 2, 1: 3, 5: 3 }[v.click] ?? 0);
    for (const style of ['crisp', 'full', 'phone'] as const)
      for (const event of ['tap', 'selection', 'toggleOn', 'longPress', 'reject'] as const) {
        const [light, medium, strong] = VIBRATION_STRENGTHS.map((strength) =>
          push(vibrationFor(event, { style, strength })),
        );
        expect(medium).toBeGreaterThanOrEqual(light!);
        expect(strong).toBeGreaterThanOrEqual(medium!);
      }
  });
});

describe('one vibration for each tap', () => {
  beforeEach(() => {
    setPlatform('android');
    jest.mocked(requireOptionalNativeModule).mockReturnValue(phone);
  });

  it('leaves out its own when the work vibrates, except to say it went wrong', () => {
    tapWith('tap', () => haptic('confirm'));
    expect(phone.strokes.mock.calls).toEqual([
      [
        [1, 1],
        [0.7, 1],
        [0, 80],
      ],
    ]);
    phone.strokes.mockClear();
    tapWith('tap', () => {});
    expect(played()).toBe(1);
    // Felt on the way down: nothing more on the way up.
    tapWith('tap', () => haptic('confirm'), true);
    expect(played()).toBe(1);
    tapWith('tap', () => haptic('reject'), true);
    expect(played()).toBe(2);
    // What comes later, once something was sent, is no part of the tap.
    haptic('confirm');
    expect(played()).toBe(3);
  });

  it('comes as the finger lands on a button, and as it lifts where you may be scrolling', async () => {
    // The tests' ScrollView is a stand-in that leaves this out.
    const Scrolls = (ScrollView as unknown as { Context: Context<unknown> }).Context;
    await render(
      <View>
        <IconButton icon="x" accessibilityLabel="Fixed" onPress={() => haptic('selection')} />
        <Button label="Save" onPress={() => haptic('confirm')} />
        <Scrolls value={{ horizontal: false }}>
          <IconButton icon="x" accessibilityLabel="In a list" onPress={() => {}} />
        </Scrolls>
      </View>,
    );
    await fireEvent(screen.getByLabelText('Fixed'), 'pressIn');
    expect(played()).toBe(1);
    await fireEvent.press(screen.getByLabelText('Fixed'));
    expect(played()).toBe(1);
    // A button that saves: once, when it's done.
    await fireEvent(screen.getByLabelText('Save'), 'pressIn');
    expect(played()).toBe(1);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(played()).toBe(2);
    await fireEvent(screen.getByLabelText('In a list'), 'pressIn');
    expect(played()).toBe(2);
    await fireEvent.press(screen.getByLabelText('In a list'));
    expect(played()).toBe(3);
  });

  it('is one for a switch and for a choice, and none for the choice already made', async () => {
    const change = jest.fn(() => haptic('confirm'));
    await render(
      <View>
        <Switch value={false} onValueChange={() => {}} accessibilityLabel="Rollover" />
        <SegmentedControl
          accessibilityLabel="Month"
          value="a"
          onChange={change}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ]}
        />
      </View>,
    );
    await fireEvent.press(screen.getByLabelText('Rollover'));
    expect(played()).toBe(1);
    await fireEvent.press(screen.getByLabelText('A'));
    expect(played()).toBe(1);
    await fireEvent.press(screen.getByLabelText('B'));
    expect(change).toHaveBeenCalledWith('b');
    expect(played()).toBe(2);
  });
});
