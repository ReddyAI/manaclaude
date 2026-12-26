import type { ReactElement } from 'react';
import { act, screen } from '@testing-library/react-native';
import { DEFAULT_SETTINGS, type DisplayCurrencyMode } from '@manaclaude/shared';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance } from '../../../data/store';
import { CashAccountSheet } from '../../accounts/CashAccountSheet';
import { ManualAccountSheet } from '../../accounts/ManualAccountSheet';
import { PassSheet } from '../../passes/PassSheet';
import { renderScreen } from '../../planning/__tests__/helpers';
import { GoalSheet } from '../../planning/GoalSheet';
import { AddRecurringSheet } from '../../recurring/AddRecurringSheet';
import { CashQuickAddSheet } from '../../transactions/CashQuickAdd';
import { goLive } from '../../transactions/__tests__/live';
import { resetFinance } from '../../transactions/__tests__/helpers';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

/** What the app is shown in is for looking. What you type starts in the main currency. */

const close = () => {};
const FORMS: [name: string, form: () => ReactElement][] = [
  ['a cash entry', () => <CashQuickAddSheet visible onClose={close} />],
  ['a goal', () => <GoalSheet goal={null} visible onClose={close} />],
  ['a bill', () => <AddRecurringSheet visible onClose={close} />],
  ['a gift card', () => <PassSheet pass={null} visible onClose={close} />],
  ['a cash account', () => <CashAccountSheet visible onClose={close} />],
  ['an account by hand', () => <ManualAccountSheet visible onClose={close} />],
];

let backend: Awaited<ReturnType<typeof goLive>>;
beforeEach(async () => {
  resetFinance();
  backend = await goLive(getFinance());
});
afterEach(async () => {
  backend.restore();
  setBackendConfigForTests({ url: '', token: '' });
  await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
});

const picked = (currency: string) =>
  screen
    .getAllByLabelText(currency)
    .some((option) => option.props.accessibilityState?.selected === true);

it.each(FORMS)('%s', async (_name, form) => {
  for (const displayCurrencyMode of ['INR', 'NATIVE'] satisfies DisplayCurrencyMode[]) {
    await act(() => updateSettings({ displayCurrencyMode }));
    const view = await renderScreen(form());
    expect(picked('USD')).toBe(true);
    expect(picked('INR')).toBe(false);
    await view.unmount();
  }
  await act(() => updateSettings({ primaryCurrency: 'INR', displayCurrencyMode: 'USD' }));
  await renderScreen(form());
  expect(picked('INR')).toBe(true);
});
