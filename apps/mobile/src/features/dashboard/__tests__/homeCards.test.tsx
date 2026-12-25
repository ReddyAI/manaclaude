import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { router } from 'expo-router';
import { addDays, DEFAULT_SETTINGS, todayLocal } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { homeOrder, WIDGET_CARDS } from '../cardOrder';
import { DashboardScreen } from '../DashboardScreen';
import { WelcomeSurveySheet } from '../WelcomeSurvey';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const show = (ui: React.ReactElement) =>
  render(<GestureHandlerRootView>{ui}</GestureHandlerRootView>);
const order = () => homeOrder(getSettings());

beforeEach(async () => {
  await act(() =>
    updateSettings({
      ...DEFAULT_SETTINGS,
      welcomeSurveyDone: true,
      dashboardGoals: undefined,
      homeCards: undefined,
    }),
  );
});

it('takes a card off Home, puts one on, and moves them', async () => {
  await show(<DashboardScreen />);
  expect(screen.getByTestId('net-worth')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('home-choose-cards'));

  await fireEvent.press(screen.getByTestId('home-card-hide-netWorth'));
  expect(screen.queryByTestId('net-worth')).toBeNull();
  expect(order()).toEqual(WIDGET_CARDS.filter((c) => c !== 'netWorth'));

  await fireEvent.press(screen.getByTestId('home-card-show-netWorth'));
  expect(screen.getByTestId('net-worth')).toBeTruthy();
  expect(order().at(-1)).toBe('netWorth');

  await fireEvent.press(screen.getByTestId('home-card-up-netWorth'));
  expect(order().at(-2)).toBe('netWorth');
  await fireEvent.press(screen.getByTestId('home-card-down-alerts'));
  expect(order().slice(0, 2)).toEqual(['review', 'alerts']);
  expect(screen.getByTestId('home-card-up-review').props.accessibilityState.disabled).toBe(true);

  await fireEvent.press(screen.getByTestId('home-cards-reset'));
  expect(order()).toEqual(WIDGET_CARDS);
});

it('Coming up has the card to pay among the bills, and opens it', async () => {
  const start = getFinance();
  await act(() =>
    setFinance({
      ...start,
      accounts: start.accounts.map((a) =>
        a.id === 'acc_card_cashback' ? { ...a, nextPaymentDue: addDays(todayLocal(), 1) } : a,
      ),
    }),
  );
  await show(<DashboardScreen />);
  expect(screen.getByLabelText('Cashback Visa, Tomorrow')).toBeTruthy();
  expect(screen.getByText('at least')).toBeTruthy();
  expect(screen.getByText(/of bills in 14 days/)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('coming-debt-acc_card_cashback'));
  expect(router.navigate).toHaveBeenCalledWith('/accounts/acc_card_cashback');
  await act(() => setFinance(start));
});

it('keeps the cards you picked when the survey is answered again, in its order', async () => {
  await act(() =>
    updateSettings({
      homeCards: {
        order: ['recent', 'budget', 'netWorth'],
        hidden: ['alerts', 'review', 'upcoming', 'insights', 'shared', 'cashFlow'],
      },
    }),
  );
  await show(<WelcomeSurveySheet visible onClose={jest.fn()} />);
  await fireEvent.press(screen.getByTestId('welcome-goal-net_worth'));
  await fireEvent.press(screen.getByTestId('welcome-survey-done'));
  expect(order()).toEqual(['netWorth', 'recent', 'budget']);
});
