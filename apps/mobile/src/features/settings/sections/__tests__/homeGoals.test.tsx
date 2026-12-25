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

  it('lists the usual cards when nothing is picked, with nothing to go back to', async () => {
    await renderSection();
    expect(screen.getByText(/Answer in a few taps/)).toBeTruthy();
    expect(screen.getByTestId('home-cards-now').props.children).toMatch(/^Alerts, To review, /);
    await fireEvent.press(screen.getByTestId('home-cards-open'));
    expect(screen.queryByTestId('home-cards-reset')).toBeNull();
  });

  it('names the picks, and goes back to the usual cards', async () => {
    await act(() => updateSettings({ dashboardGoals: ['budget', 'save_goals'] }));
    await renderSection();
    expect(screen.getByText(/Stick to a budget, Save for goals/)).toBeTruthy();
    expect(screen.getByTestId('home-cards-now').props.children).toMatch(/^Budget, Cash flow, /);
    await fireEvent.press(screen.getByTestId('home-cards-open'));
    await fireEvent.press(screen.getByTestId('home-cards-reset'));
    expect(getSettings().dashboardGoals).toEqual([]);
    expect(screen.getByTestId('home-cards-now').props.children).toMatch(/^Alerts, To review, /);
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
