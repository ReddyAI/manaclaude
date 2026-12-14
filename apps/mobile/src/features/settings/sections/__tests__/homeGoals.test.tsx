import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../../../data/settingsStore';
import { HomeGoalsSection } from '../HomeGoalsSection';

jest.mock('../../../../design/haptics', () => ({
  ...jest.requireActual('../../../../design/haptics'),
  haptic: jest.fn(),
}));

const renderSection = () =>
  render(
    <GestureHandlerRootView>
      <HomeGoalsSection />
    </GestureHandlerRootView>,
  );

describe('Settings, Home', () => {
  beforeEach(async () => {
    await act(() =>
      updateSettings({ ...DEFAULT_SETTINGS, welcomeSurveyDone: true, dashboardGoals: undefined }),
    );
  });

  it('says the usual order is used when nothing is picked, and cannot reset', async () => {
    await renderSection();
    expect(screen.getByText(/Nothing picked/)).toBeTruthy();
    expect(screen.getByTestId('home-goals-reset').props.accessibilityState.disabled).toBe(true);
  });

  it('names the picks and resets them', async () => {
    await act(() => updateSettings({ dashboardGoals: ['budget', 'save_goals'] }));
    await renderSection();
    expect(screen.getByText(/Stick to a budget, Save for goals/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('home-goals-reset'));
    expect(getSettings().dashboardGoals).toEqual([]);
    expect(screen.getByText(/Nothing picked/)).toBeTruthy();
  });

  it('retakes the survey with the saved picks', async () => {
    await act(() => updateSettings({ dashboardGoals: ['budget'] }));
    await renderSection();
    expect(screen.queryByTestId('welcome-survey')).toBeNull();
    await fireEvent.press(screen.getByTestId('home-goals-retake'));
    expect(screen.getByTestId('welcome-survey')).toBeTruthy();
    expect(screen.getByTestId('welcome-goal-budget').props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByTestId('welcome-goal-pay_debt'));
    await fireEvent.press(screen.getByTestId('welcome-survey-done'));
    expect(getSettings().dashboardGoals).toEqual(['budget', 'pay_debt']);
  });
});
