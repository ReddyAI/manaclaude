import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { renderScreen } from '../../planning/__tests__/helpers';
import { DEFAULT_SETTINGS, addDays, lastDayOfMonth, monthOf, todayLocal } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { RecurringScreen } from '../RecurringScreen';
import { setDecision, setRecurringStatus } from '../actions';

const find = (id: string) => getFinance().recurring.find((r) => r.id === id)!;
const thisMonth = () => within(screen.getByTestId('recurring-group-this_month'));

describe('Recurring', () => {
  beforeEach(async () => {
    const data = createSampleData();
    const today = todayLocal();
    // Netflix just went up and is due today, so it is always in "Rest of" this month.
    // The internet bill is due early next month, so it is always in "After" this month.
    data.recurring = data.recurring.map((r) =>
      r.id === 'rec_internet'
        ? { ...r, nextDueDate: addDays(lastDayOfMonth(monthOf(today)), 3) }
        : r.id === 'rec_netflix'
          ? {
              ...r,
              expectedAmount: -2_299,
              nextDueDate: today,
              priceHistory: [
                { date: addDays(today, -62), amount: -1_799 },
                { date: addDays(today, -31), amount: -1_799 },
                { date: addDays(today, -1), amount: -2_299 },
              ],
            }
          : r,
    );
    await act(() => {
      setFinance(data);
      updateSettings({ ...DEFAULT_SETTINGS, recurringView: undefined });
    });
  });

  it('warns about a price increase with the percent and yearly cost', async () => {
    await renderScreen(<RecurringScreen />);
    expect(screen.getByTestId('increase-rec_netflix').props.children).toContain('went up 28%');
  });

  it('groups active items into this month and after it, by kind inside each', async () => {
    await renderScreen(<RecurringScreen />);
    const now = screen.getByTestId('recurring-group-this_month-subscription');
    expect(within(now).getByTestId('recurring-rec_netflix')).toBeTruthy();
    const later = screen.getByTestId('recurring-group-later-bill');
    expect(within(later).getByTestId('recurring-rec_internet')).toBeTruthy();
    expect(thisMonth().queryByTestId('recurring-rec_internet')).toBeNull();
    // The total due this month sits on this month's header; each item shows once.
    expect(thisMonth().getByTestId('recurring-due-total')).toBeTruthy();
    expect(screen.getAllByTestId('recurring-rec_netflix')).toHaveLength(1);
  });

  it('switches to a grid of cards and remembers it on this device', async () => {
    await renderScreen(<RecurringScreen />);
    expect(screen.queryByTestId('recurring-grid')).toBeNull();
    await fireEvent.press(screen.getByTestId('recurring-view-grid'));
    expect(getSettings().recurringView).toBe('grid');
    expect(screen.getAllByTestId('recurring-grid').length).toBeGreaterThan(0);
    // A card opens the same sheet as a row.
    await fireEvent.press(screen.getByTestId('recurring-rec_netflix'));
    expect(screen.getByTestId('recurring-sheet')).toBeTruthy();
    expect(screen.getByLabelText('Keep')).toBeTruthy();
  });

  it('opens in the grid view when that was the last choice', async () => {
    await act(() => updateSettings({ recurringView: 'grid' }));
    await renderScreen(<RecurringScreen />);
    expect(screen.getAllByTestId('recurring-grid').length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByTestId('recurring-view-list'));
    expect(getSettings().recurringView).toBe('list');
    expect(screen.queryByTestId('recurring-grid')).toBeNull();
  });

  it('changes a keep / cancel / review decision', async () => {
    await renderScreen(<RecurringScreen />);
    await fireEvent.press(screen.getByTestId('recurring-rec_netflix'));
    await fireEvent.press(screen.getByLabelText('Keep'));
    expect(find('rec_netflix').decision).toBe('keep');
    await fireEvent.press(screen.getByLabelText('Cancel'));
    expect(find('rec_netflix').decision).toBe('cancel');
  });

  it('moves a cancelled subscription out of the active list', async () => {
    await renderScreen(<RecurringScreen />);
    await fireEvent.press(screen.getByTestId('recurring-rec_gym'));
    await fireEvent.press(screen.getByTestId('recurring-mark-cancelled'));
    expect(find('rec_gym').status).toBe('cancelled');
    // Archived is collapsed until opened.
    expect(screen.getByText('Archived (1)')).toBeTruthy();
    expect(screen.queryByText('Cancelled')).toBeNull();
    await fireEvent.press(screen.getByTestId('recurring-archived-toggle'));
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
  });

  it('pauses a subscription: out of This month and the totals, into Paused', async () => {
    await renderScreen(<RecurringScreen />);
    expect(thisMonth().getByTestId('recurring-rec_netflix')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recurring-rec_netflix'));
    await fireEvent.press(screen.getByTestId('recurring-pause'));
    expect(find('rec_netflix').status).toBe('paused');
    expect(thisMonth().queryByTestId('recurring-rec_netflix')).toBeNull();
    expect(screen.queryByTestId('increase-rec_netflix')).toBeNull();
    expect(screen.getByText('Paused')).toBeTruthy();
  });

  it('resumes a paused one', async () => {
    await act(() => setRecurringStatus('rec_netflix', 'paused'));
    await renderScreen(<RecurringScreen />);
    expect(screen.getByText('Paused')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recurring-rec_netflix'));
    await fireEvent.press(screen.getByTestId('recurring-resume'));
    expect(find('rec_netflix').status).toBe('active');
    expect(thisMonth().getByTestId('recurring-rec_netflix')).toBeTruthy();
  });

  it('archives a bill and brings it back', async () => {
    await renderScreen(<RecurringScreen />);
    await fireEvent.press(screen.getByTestId('recurring-rec_internet'));
    await fireEvent.press(screen.getByTestId('recurring-archive'));
    expect(find('rec_internet').status).toBe('cancelled');
    expect(screen.queryByTestId('recurring-rec_internet')).toBeNull();
    await fireEvent.press(screen.getByTestId('recurring-archived-toggle'));
    expect(screen.getByText('Archived')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recurring-rec_internet'));
    await fireEvent.press(screen.getByTestId('recurring-reactivate'));
    expect(find('rec_internet').status).toBe('active');
  });

  it('shows the monthly total in both currencies in Both mode', async () => {
    await act(() => updateSettings({ displayCurrencyMode: 'BOTH' }));
    await renderScreen(<RecurringScreen />);
    expect(screen.getAllByText(/₹/).length).toBeGreaterThan(0);
  });
});

describe('recurring actions', () => {
  it('sets and clears a decision', async () => {
    await act(() => setFinance(createSampleData()));
    await act(() => setDecision('rec_spotify', 'review'));
    expect(find('rec_spotify').decision).toBe('review');
    await act(() => setRecurringStatus('rec_spotify', 'cancelled'));
    expect(find('rec_spotify')).toMatchObject({ status: 'cancelled', decision: 'cancel' });
  });
});
