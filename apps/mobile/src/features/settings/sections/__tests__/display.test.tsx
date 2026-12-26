import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../../../data/settingsStore';
import { DisplaySection } from '../DisplaySection';

beforeEach(async () => {
  await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
});

it("offers each account's own currency, which the button in the header leaves out", async () => {
  await render(<DisplaySection />);
  expect(screen.getByText('USD + INR')).toBeTruthy();
  await fireEvent.press(screen.getByText("Each account's own currency"));
  expect(getSettings().displayCurrencyMode).toBe('NATIVE');
  await fireEvent.press(screen.getByTestId('display-currency-INR'));
  expect(getSettings().displayCurrencyMode).toBe('INR');
});
