import { act, fireEvent, screen } from '@testing-library/react-native';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { saveFile } from '../../export/saveFile';
import { TransactionListRoute } from '../TransactionListRoute';
import { TransactionsScreen } from '../TransactionsScreen';
import { addView } from '../views';
import { noFilter } from '../filters';
import { resetFinance } from './helpers';

import '@shopify/flash-list/jestSetup';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams,
  usePathname: () => '/transactions',
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../export/saveFile', () => ({ SAVE_LABEL: 'Share', saveFile: jest.fn() }));

const found = () =>
  screen.queryByTestId('transactions-found')?.props.children as string | undefined;
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

beforeEach(async () => {
  resetFinance();
  mockParams = {};
  jest.mocked(saveFile).mockReset().mockResolvedValue(undefined);
  await act(() => updateSettings({ ...DEFAULT_SETTINGS, savedViews: [] }));
});

describe('filtering the list', () => {
  it('counts what a filter finds before it is applied, then shows it as chips', async () => {
    await renderScreen(<TransactionsScreen />);
    expect(found()).toBeUndefined();
    await press('open-filter');
    await press('filter-period-this_month');
    await fireEvent.press(screen.getByText('Money out'));
    const label = /^Show (\d+) transactions?$/.exec(
      screen.getByTestId('filter-apply').props.accessibilityLabel as string,
    );
    expect(Number(label?.[1])).toBeGreaterThan(0);
    // Behind the sheet the list has not moved yet.
    expect(found()).toBeUndefined();
    await press('filter-apply');
    expect(found()).toBe(`${label![1]} transactions`);
    expect(screen.getByTestId('filter-chip-period')).toBeTruthy();

    // Each chip takes its own part out; the last one gives the whole list back.
    await press('filter-chip-period');
    expect(screen.queryByTestId('filter-chip-period')).toBeNull();
    expect(screen.getByTestId('filter-chip-direction')).toBeTruthy();
    await press('filter-chip-direction');
    expect(found()).toBeUndefined();
  });

  it('picks several categories and says which', async () => {
    await renderScreen(<TransactionsScreen />);
    await press('open-filter');
    await press('filter-categoryIds');
    await press('filter-pick-cat_groceries');
    await press('filter-pick-cat_coffee');
    await press('filter-pick-done');
    expect(screen.getByText('Groceries, Coffee')).toBeTruthy();
    await press('filter-apply');
    expect(screen.getByTestId('filter-chip-categoryIds-cat_groceries')).toBeTruthy();
    expect(screen.getByTestId('filter-chip-categoryIds-cat_coffee')).toBeTruthy();
    const shown = found();
    await press('filter-chip-categoryIds-cat_coffee');
    expect(found()).not.toBe(shown);
  });

  it('refuses an amount it cannot read', async () => {
    await renderScreen(<TransactionsScreen />);
    await press('open-filter');
    await fireEvent.changeText(screen.getByTestId('filter-min'), 'abc');
    expect(screen.getByText('Type an amount, such as 25.')).toBeTruthy();
    expect(screen.getByTestId('filter-apply').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('filter-min'), '50');
    await press('filter-apply');
    expect(screen.getByTestId('filter-chip-amount')).toBeTruthy();
  });

  it('gives a way back when nothing matches', async () => {
    await renderScreen(<TransactionsScreen />);
    await press('open-filter');
    await fireEvent.changeText(screen.getByTestId('filter-min'), '9999999');
    expect(screen.getByTestId('filter-apply').props.accessibilityLabel).toBe('Nothing matches');
    await press('filter-apply');
    expect(screen.getByTestId('transactions-no-match')).toBeTruthy();
    await fireEvent.press(screen.getByText('Clear the filter'));
    expect(screen.queryByTestId('transactions-no-match')).toBeNull();
  });
});

describe('saved views', () => {
  it('keeps a filter under a name, applies it with one tap and takes it off with another', async () => {
    await renderScreen(<TransactionsScreen />);
    await press('open-filter');
    await press('filter-period-this_month');
    await press('filter-apply');
    const count = found();
    await press('open-view');
    await press('view-name');
    expect(screen.getByTestId('view-name-field').props.value).toBe('This month');
    await fireEvent.changeText(screen.getByTestId('view-name-field'), 'My month');
    await press('view-save');
    const [view] = getSettings().savedViews ?? [];
    expect(view).toMatchObject({ name: 'My month', filter: { period: 'this_month' } });

    await press(`saved-view-${view!.id}`);
    expect(found()).toBeUndefined();
    await press(`saved-view-${view!.id}`);
    expect(found()).toBe(count);
    // The view says it all, so its parts are not repeated beside it.
    expect(screen.queryByTestId('filter-chip-period')).toBeNull();
  });

  it('renames, changes and deletes a view', async () => {
    await act(async () => {
      addView('Food', { ...noFilter(), categoryIds: ['cat_groceries'] });
      addView('Other', { ...noFilter(), period: 'last_year' });
    });
    const id = getSettings().savedViews![0]!.id;
    await renderScreen(<TransactionsScreen />);
    await press(`saved-view-${id}`);
    await press('open-view');
    await press('view-rename');
    await fireEvent.changeText(screen.getByTestId('view-name-field'), 'other');
    await press('view-save');
    expect(screen.getByText('You already have a view with this name.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('view-name-field'), 'Groceries');
    await press('view-save');
    expect(getSettings().savedViews![0]!.name).toBe('Groceries');

    // A change on top of a view can be saved back into it.
    await press('open-filter');
    await press('filter-categoryIds');
    await press('filter-pick-cat_coffee');
    await press('filter-pick-done');
    await press('filter-apply');
    await press('open-view');
    await press('view-update');
    expect(getSettings().savedViews![0]!.filter.categoryIds).toEqual([
      'cat_groceries',
      'cat_coffee',
    ]);

    await press('open-view');
    await press('view-delete');
    expect(getSettings().savedViews!.map((v) => v.name)).toEqual(['Other']);
  });
});

describe('what a list adds up to', () => {
  it('opens from the line above it, and saves the list as a spreadsheet', async () => {
    await renderScreen(<TransactionsScreen />);
    await press('open-filter');
    await press('filter-categoryIds');
    await press('filter-pick-cat_groceries');
    await press('filter-pick-done');
    await press('filter-apply');
    await press('open-view');
    expect(screen.getByTestId('view-out')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('view-export'));
    });
    const file = jest.mocked(saveFile).mock.calls[0]![0];
    expect(file.name).toBe('groceries-2026-11-05.csv');
    expect((file.content as string).split('\r\n').length).toBeGreaterThan(3);
  });

  it('says so when the file could not be saved', async () => {
    jest.mocked(saveFile).mockRejectedValue(new Error('no room'));
    await renderScreen(<TransactionsScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText(/Search/), 'coffee');
    await press('open-view');
    await act(async () => {
      fireEvent.press(screen.getByTestId('view-export'));
    });
    expect(screen.getByTestId('view-problem').props.children).toBe(
      'The file could not be saved. Try again.',
    );
  });
});

describe('changing many on a phone', () => {
  const rowsShown = () =>
    getFinance()
      .transactions.filter(
        (t) => screen.queryByTestId(`txn-${t.id}`) && !t.transferLinkId && !t.isSplitParent,
      )
      .slice(0, 2)
      .map((t) => t.id);
  const txn = (id: string) => getFinance().transactions.find((t) => t.id === id)!;

  it('starts with a long press, and one category goes on all of them', async () => {
    await renderScreen(<TransactionsScreen />);
    const [a, b] = rowsShown() as [string, string];
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
    await fireEvent(screen.getByTestId(`txn-${a}`), 'longPress');
    expect(screen.getByTestId('table-selected').props.children).toBe('1 selected');
    // From now on a tap selects instead of opening.
    await press(`txn-${b}`);
    expect(screen.getByTestId('table-selected').props.children).toBe('2 selected');
    await press('bulk-category');
    await press('category-cat_travel');
    expect(txn(a).categoryId).toBe('cat_travel');
    expect(txn(b).categoryId).toBe('cat_travel');
    // The selection stays, so a tag can follow.
    await press('bulk-tags');
    const tag = getFinance().tags[0]!;
    await press(`bulk-tag-${tag.id}`);
    await press('bulk-tags-save');
    expect(txn(a).tagIds).toContain(tag.id);
    expect(txn(b).tagIds).toContain(tag.id);

    await press('bulk-exclude');
    expect(txn(a).excluded && txn(b).excluded).toBe(true);
    await press('bulk-exclude');
    expect(txn(a).excluded || txn(b).excluded).toBe(false);

    await press('bulk-clear');
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
  });

  it('selects every row of a filter', async () => {
    await renderScreen(<TransactionsScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText(/Search/), 'groceries');
    const count = Number(/^\d+/.exec(found()!)![0]);
    await press('open-view');
    await press('view-select-all');
    expect(screen.getByTestId('table-selected').props.children).toBe(`${count} selected`);
  });

  it('ends when the last one is let go', async () => {
    await renderScreen(<TransactionsScreen />);
    const [a] = rowsShown() as [string];
    await fireEvent(screen.getByTestId(`txn-${a}`), 'longPress');
    await press(`txn-${a}`);
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
  });
});

describe('a list opened from a chart or a total', () => {
  it('starts with the filter in its address, under its own title', async () => {
    mockParams = { title: 'Groceries this year', categories: 'cat_groceries', period: 'this_year' };
    await renderScreen(<TransactionListRoute />);
    expect(screen.getByText('Groceries this year')).toBeTruthy();
    expect(screen.getByTestId('filter-chip-period')).toBeTruthy();
    expect(found()).toMatch(/^\d+ transactions$/);
    // The queue and the shortcuts belong to the tab.
    expect(screen.queryByText(/^To review/)).toBeNull();
  });
});
