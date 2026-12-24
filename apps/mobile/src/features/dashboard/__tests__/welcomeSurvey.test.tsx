import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { getSettings, loadSettings, updateSettings } from '../../../data/settingsStore';
import { DashboardScreen } from '../DashboardScreen';
import { WelcomeSurveyGate, WelcomeSurveySheet } from '../WelcomeSurvey';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

const inRoot = (ui: ReactElement) => <GestureHandlerRootView>{ui}</GestureHandlerRootView>;

type Node = { props?: { testID?: unknown }; children?: (Node | string)[] | null };

/** The tree's texts and test ids in render order. */
function walk(node: Node | Node[] | string | null, out: string[]): string[] {
  if (node === null) return out;
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) for (const n of node) walk(n, out);
  else {
    if (typeof node.props?.testID === 'string') out.push(node.props.testID);
    for (const c of node.children ?? []) walk(c, out);
  }
  return out;
}

/** Where a text or test id first shows in the rendered tree, to compare card order. */
const at = (text: string) => walk(screen.toJSON() as Node | Node[] | null, []).indexOf(text);

describe('first-run survey', () => {
  beforeEach(async () => {
    await act(() =>
      updateSettings({
        ...DEFAULT_SETTINGS,
        welcomeSurveyDone: undefined,
        dashboardGoals: undefined,
      }),
    );
  });

  it('saves the picks in the order picked', async () => {
    const onClose = jest.fn();
    await render(inRoot(<WelcomeSurveySheet visible onClose={onClose} />));
    expect(screen.getByText('What do you want Billionaire to help with?')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('welcome-goal-pay_debt'));
    await fireEvent.press(screen.getByTestId('welcome-goal-track_spending'));
    await fireEvent.press(screen.getByTestId('welcome-goal-budget'));
    await fireEvent.press(screen.getByTestId('welcome-goal-budget'));
    await fireEvent.press(screen.getByTestId('welcome-survey-done'));
    expect(getSettings()).toMatchObject({
      welcomeSurveyDone: true,
      dashboardGoals: ['pay_debt', 'track_spending'],
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('skipping marks it done and keeps the answers you had', async () => {
    await act(() => updateSettings({ dashboardGoals: ['net_worth'] }));
    await render(inRoot(<WelcomeSurveySheet visible onClose={() => {}} initial={['net_worth']} />));
    await fireEvent.press(screen.getByTestId('welcome-goal-bills'));
    await fireEvent.press(screen.getByTestId('welcome-survey-skip'));
    expect(getSettings()).toMatchObject({ welcomeSurveyDone: true, dashboardGoals: ['net_worth'] });
  });

  it('shows once on a first launch, and not before settings load', async () => {
    await render(inRoot(<WelcomeSurveyGate />));
    expect(screen.queryByTestId('welcome-survey')).toBeNull();
    await AsyncStorage.clear();
    await act(async () => {
      await loadSettings();
    });
    expect(screen.getByTestId('welcome-survey')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('welcome-survey-skip'));
    expect(getSettings().welcomeSurveyDone).toBe(true);
  });

  it('stays away once answered', async () => {
    await AsyncStorage.setItem('mana.settings.v1', JSON.stringify({ welcomeSurveyDone: true }));
    await act(async () => {
      await loadSettings();
    });
    await render(inRoot(<WelcomeSurveyGate />));
    expect(screen.queryByTestId('welcome-survey')).toBeNull();
  });
});

describe('dashboard order from the answers', () => {
  beforeEach(async () => {
    await act(() => updateSettings({ ...DEFAULT_SETTINGS, welcomeSurveyDone: true }));
  });

  it('widget grid: the usual order with no answers', async () => {
    await act(() => updateSettings({ dashboardGoals: [] }));
    await render(inRoot(<DashboardScreen />));
    expect(at('spending-chart')).toBeGreaterThan(-1);
    expect(at('spending-chart')).toBeLessThan(at('home-review'));
    expect(at('home-review')).toBeLessThan(at('Coming up'));
    expect(at('Coming up')).toBeLessThan(at('Net worth'));
  });

  it('widget grid: net worth moves up when it was picked, under the chart', async () => {
    await act(() => updateSettings({ dashboardGoals: ['net_worth'] }));
    await render(inRoot(<DashboardScreen />));
    expect(at('spending-chart')).toBeLessThan(at('Net worth'));
    expect(at('Net worth')).toBeGreaterThan(-1);
    expect(at('Net worth')).toBeLessThan(at('home-review'));
  });

  it('safe to spend: the spending chart moves up for Track spending', async () => {
    await act(() =>
      updateSettings({ dashboardLayout: 'safe_to_spend', dashboardGoals: ['track_spending'] }),
    );
    await render(inRoot(<DashboardScreen />));
    expect(at('Safe to spend this month')).toBeGreaterThan(-1);
    expect(at('Safe to spend this month')).toBeLessThan(at('spending-chart'));
    expect(at('spending-chart')).toBeLessThan(at('Bills still due'));
  });
});
