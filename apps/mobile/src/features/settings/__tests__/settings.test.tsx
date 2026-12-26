import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { goTo } from '../../../navigation/navigate';
import { isSettingsPage, SETTINGS_PAGES } from '../../../navigation/settingsPages';
import { SettingsScreen } from '../SettingsScreen';

jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));

describe('Settings', () => {
  beforeEach(async () => {
    await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
  });

  it('switches the look', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('look-compact'));
    expect(getSettings().look).toBe('compact');
    await fireEvent.press(screen.getByTestId('look-warm'));
    expect(getSettings().look).toBe('warm');
  });

  it("changes the colours of the look that has several, and starts with graphite's", async () => {
    await render(<SettingsScreen />);
    expect(screen.getByTestId('palette-graphite').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('palette-teal'));
    expect(getSettings().palette).toBe('teal');
    expect(screen.getByTestId('palette-teal').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('look-warm'));
    expect(screen.queryByTestId('palette-teal')).toBeNull();
    // Still there when you come back to it.
    await fireEvent.press(screen.getByTestId('look-midnight'));
    expect(getSettings().palette).toBe('teal');
  });

  it('turns haptics off', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('switch-haptics'));
    expect(getSettings().hapticsEnabled).toBe(false);
  });

  it('turns AI off on its own page', async () => {
    await render(<SettingsScreen page="ai" />);
    expect(screen.getByTestId('screen-settings-ai')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('switch-ai'));
    expect(getSettings().aiEnabled).toBe(false);
  });

  it('opens each page from the list', async () => {
    await render(<SettingsScreen />);
    for (const page of ['display', 'budgets', 'money', 'review', 'rates', 'backend', 'ai']) {
      await fireEvent.press(screen.getByTestId(`settings-${page}`));
      expect(goTo).toHaveBeenLastCalledWith(`/settings/${page}`);
    }
  });

  it('asks about what is unclear until you choose otherwise', async () => {
    const { unmount } = await render(<SettingsScreen page="review" />);
    expect(screen.getByRole('button', { selected: true })).toHaveTextContent(/^What's unclear/);
    await fireEvent.press(screen.getByTestId('ask-about-everything'));
    expect(getSettings().askAbout).toBe('everything');
    await fireEvent.press(screen.getByTestId('ask-about-filed'));
    expect(jest.mocked(goTo).mock.lastCall![0]).toMatch(/^\/transactions\/list\?/);
    await unmount();
    await render(<SettingsScreen />);
    expect(screen.getByText('Everything new')).toBeTruthy();
  });

  it('takes cash back off spending only when it is switched on', async () => {
    await render(<SettingsScreen page="money" />);
    expect(screen.queryByTestId('reset-money-policies')).toBeNull();
    await fireEvent(screen.getByLabelText('Take cash back off spending'), 'valueChange', true);
    expect(getSettings().moneyPolicies.cashBack).toBe('reduce_category');
    await fireEvent.press(screen.getByTestId('reset-money-policies'));
    expect(getSettings().moneyPolicies.cashBack).toBe('leave_out');
  });

  it('has a page for every address, and says no to others', () => {
    for (const page of Object.keys(SETTINGS_PAGES)) expect(isSettingsPage(page)).toBe(true);
    expect(isSettingsPage('toString')).toBe(false);
    expect(isSettingsPage(undefined)).toBe(false);
  });

  it('starts with the default money policies from the brief', async () => {
    expect(getSettings().moneyPolicies).toEqual({
      transfers: 'exclude',
      cardPayments: 'exclude',
      investmentContributions: 'exclude',
      loanPrincipal: 'exclude',
      refunds: 'reduce_category',
      cashBack: 'leave_out',
      categoryFloor: 'none',
      pendingTransactions: 'include',
    });
  });
});
