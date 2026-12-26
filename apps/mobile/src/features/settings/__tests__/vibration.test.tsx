import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { updateSettings } from '../../../data/settingsStore';
import { loadVibration } from '../../../data/vibration';
import { haptic } from '../../../design/haptics';
import { AppearanceSection } from '../sections/AppearanceSection';

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(() => null),
}));

const phone = {
  abilities: jest.fn(() => ({ clicks: true, strokes: false, pulses: true })),
  click: jest.fn(),
  strokes: jest.fn(),
  pulses: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
});

it('has nothing to pick from where the app has no vibrations of its own', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  await render(<AppearanceSection />);
  expect(screen.queryByTestId('open-vibration')).toBeNull();
});

it('lets you feel each version, keeps the one you pick, and says which ones the phone lacks', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(phone);
  await render(<AppearanceSection />);
  expect(screen.getByText('Full, strong')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('open-vibration'));
  expect(screen.getByText("This phone's motor has no such thing")).toBeTruthy();

  phone.pulses.mockClear();
  await fireEvent.press(screen.getByTestId('vibration-try-reject'));
  expect(phone.pulses.mock.calls).toEqual([
    [
      [28, 60, 40],
      [255, 0, 255],
    ],
  ]);

  // The new one is felt as soon as it's picked, once.
  await fireEvent.press(screen.getByTestId('vibration-phone'));
  expect(phone.click.mock.calls).toEqual([[5]]);
  // The other "Light" on this page is the colour scheme.
  const strength = within(screen.getByTestId('vibration-sheet'));
  await fireEvent.press(strength.getByLabelText('Light'));
  expect(phone.click).toHaveBeenLastCalledWith(2);
  expect(phone.click).toHaveBeenCalledTimes(2);
  expect(screen.getAllByText("Phone's own, light").length).toBeGreaterThan(0);

  // It lasts: read again as the app starts.
  expect(JSON.parse((await AsyncStorage.getItem('mana.vibration.v1'))!)).toEqual({
    style: 'phone',
    strength: 'light',
  });
  await act(() => loadVibration());
  haptic('longPress');
  expect(phone.click).toHaveBeenLastCalledWith(0);
});

it('goes away with the vibrations', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(phone);
  await render(<AppearanceSection />);
  expect(screen.getByTestId('open-vibration')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('switch-haptics'));
  expect(screen.queryByTestId('open-vibration')).toBeNull();
  await act(() => updateSettings({ hapticsEnabled: true }));
});
