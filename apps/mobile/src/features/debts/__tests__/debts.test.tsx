import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DEFAULT_SETTINGS, type FinanceDataset, type Settings } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { renderScreen } from '../../planning/__tests__/helpers';
import { DebtsDue } from '../DebtsDue';
import { DebtSection } from '../DebtSection';
import { DebtsScreen } from '../DebtsScreen';
import { useDebts } from '../../../data/debts';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));

/** The sample's Cashback Visa: due on the 27th, at least $35, 24.99%. Today is Nov 5. */
const text = (id: string) => screen.getByTestId(id).props.children as string;
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, value: string) => fireEvent.changeText(screen.getByTestId(id), value);
const closed = (id: string) =>
  waitFor(() => expect(screen.queryByTestId(id)).toBeNull(), { timeout: 3000 });

async function start(
  settings: Partial<Settings> = {},
  more: (data: FinanceDataset) => FinanceDataset = (d) => d,
) {
  await act(() => {
    setFinance(more(createSampleData()));
    updateSettings({
      ...DEFAULT_SETTINGS,
      debtTerms: undefined,
      debtPlan: undefined,
      ...settings,
    });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('on the page of a card', () => {
  it('shows when it is due, the least it takes, its statement and its interest', async () => {
    await start();
    await renderScreen(<DebtSection accountId="acc_card_cashback" />);
    expect(screen.getByText('Nov 27')).toBeTruthy();
    expect(screen.getByText('$35.00')).toBeTruthy();
    expect(screen.getByText('$982.15 on Nov 2')).toBeTruthy();
    expect(screen.getByText('24.99% a year')).toBeTruthy();
    await press('debt-plan');
    expect(goTo).toHaveBeenCalledWith('/networth/debts');
  });

  it('asks for what the bank does not send, and keeps what you type', async () => {
    await start();
    await renderScreen(<DebtSection accountId="acc_card_travel" />);
    expect(screen.getByText('Add the day')).toBeTruthy();
    await press('debt-due');
    expect(text('debt-bank')).toBe("Your bank doesn't send these. They are on your statement.");
    await type('debt-day', '32');
    await type('debt-minimum', '40');
    await type('debt-rate', '21.5 %');
    await press('debt-save');
    expect(screen.getByText('Enter a day from 1 to 31')).toBeTruthy();
    expect(getSettings().debtTerms).toBeUndefined();
    await type('debt-day', '18');
    await press('debt-save');
    await closed('debt-sheet');
    expect(getSettings().debtTerms).toEqual({
      acc_card_travel: { dueDay: 18, minimum: 4_000, interestRate: '21.5' },
    });
    expect(screen.getByText('Nov 18')).toBeTruthy();
    expect(screen.getByText('21.5% a year')).toBeTruthy();
  });

  it('goes back to the bank for what you clear', async () => {
    await start({ debtTerms: { acc_card_cashback: { dueDay: 3, autopay: true } } });
    await renderScreen(<DebtSection accountId="acc_card_cashback" />);
    expect(screen.getByText('Dec 3')).toBeTruthy();
    expect(screen.getByText('Automatically')).toBeTruthy();
    await press('debt-due');
    expect(text('debt-bank')).toBe(
      'Your bank says: due on day 27, at least $35.00, 24.99% interest. What you leave empty follows it.',
    );
    await type('debt-day', '');
    await fireEvent(screen.getByTestId('debt-autopay'), 'valueChange', false);
    await press('debt-save');
    await closed('debt-sheet');
    expect(getSettings().debtTerms).toEqual({});
    expect(screen.getByText('Nov 27')).toBeTruthy();
  });

  it('opens the bill that stands for a loan', async () => {
    await start();
    await renderScreen(<DebtSection accountId="acc_auto_loan" />);
    await press('debt-bill');
    expect(goTo).toHaveBeenCalledWith('/recurring/rec_auto_loan');
  });

  it('is not there for an account that owes nothing by its kind', async () => {
    await start();
    await renderScreen(<DebtSection accountId="acc_checking" />);
    expect(screen.queryByTestId('debt-section')).toBeNull();
  });
});

describe('Cards and loans', () => {
  it('lists them all, and says when the ones it can plan are paid off', async () => {
    await start();
    await renderScreen(<DebtsScreen />);
    for (const id of ['acc_card_cashback', 'acc_card_travel', 'acc_auto_loan'])
      expect(screen.getByTestId(`debt-${id}`)).toBeTruthy();
    expect(text('payoff-when')).toMatch(/^Debt free in \w+ \d{4}$/);
    expect(text('payoff-cost')).toMatch(/ of \$487, \$[\d,]+ of it in interest\.$/);
    // Even without anything on top: what the loan took goes to the card once the loan is gone.
    expect(text('payoff-saves')).toMatch(/ sooner than with only the minimums\.$/);
    expect(text('payoff-notes')).toContain('Once one is gone, what it took goes to the next.');
    expect(text('payoff-notes')).toContain('Not counted yet: Travel Rewards Card.');
  });

  it('shows what an amount on top saves, and keeps it', async () => {
    await start();
    await renderScreen(<DebtsScreen />);
    const before = text('payoff-when');
    await fireEvent.press(screen.getByText('$250'));
    expect(getSettings().debtPlan).toEqual({
      extra: { amount: 25_000, currency: 'USD' },
      order: 'rate',
    });
    expect(text('payoff-when')).not.toBe(before);
    expect(text('payoff-saves')).toMatch(/^\$[\d,]+ less interest and .* sooner than with only/);
    // Both lines are in the chart now.
    expect(screen.getByText('Only the minimums')).toBeTruthy();
    expect(text('payoff-order-note')).toBe('This way costs the least.');

    await fireEvent.press(screen.getByText('Smallest debt'));
    expect(getSettings().debtPlan?.order).toBe('balance');
    expect(text('payoff-order-note')).toMatch(/^Fewer bills sooner/);
  });

  it('follows an amount while it is typed, and keeps it when you are done', async () => {
    await start();
    await renderScreen(<DebtsScreen />);
    const before = text('payoff-when');
    await type('payoff-extra', '333');
    expect(text('payoff-when')).not.toBe(before);
    expect(getSettings().debtPlan).toBeUndefined();
    await fireEvent(screen.getByTestId('payoff-extra'), 'endEditing');
    expect(getSettings().debtPlan?.extra).toEqual({ amount: 33_300, currency: 'USD' });
    await type('payoff-extra', 'lots');
    expect(screen.getByText('Enter an amount like 150')).toBeTruthy();
    await fireEvent(screen.getByTestId('payoff-extra'), 'endEditing');
    expect(getSettings().debtPlan?.extra.amount).toBe(33_300);
  });

  it('says so when the payments never get there', async () => {
    await start(
      { debtTerms: { acc_card_cashback: { interestRate: '60', minimum: 1_000 } } },
      (d) => ({ ...d, accounts: d.accounts.filter((a) => a.id === 'acc_card_cashback') }),
    );
    await renderScreen(<DebtsScreen />);
    expect(text('payoff-when')).toBe('Never, at these payments');
    expect(text('payoff-cost')).toBe(
      'You pay $10 a month, and the interest eats it up. Try more on top.',
    );
    expect(screen.queryByTestId('payoff-saves')).toBeNull();
    // One debt has no order to pick.
    expect(screen.queryByText('Smallest debt')).toBeNull();
    await fireEvent.press(screen.getByText('$100'));
    expect(text('payoff-saves')).toBe('Paying only the minimums, you would never be done.');
  });

  it('asks for the rate and the smallest payment when nothing can be planned', async () => {
    await start({}, (d) => ({
      ...d,
      accounts: d.accounts.filter((a) => a.id === 'acc_card_travel' || a.id === 'acc_checking'),
    }));
    await renderScreen(<DebtsScreen />);
    expect(text('payoff-empty')).toMatch(/^Add the rate and the smallest payment/);
    expect(screen.getByText('Add its rate and smallest payment')).toBeTruthy();
    await press('debt-acc_card_travel');
    await type('debt-minimum', '40');
    await type('debt-rate', '22');
    await press('debt-save');
    await closed('debt-sheet');
    expect(text('payoff-when')).toMatch(/^Debt free in/);
  });

  it('leaves a card paid in full out of the plan', async () => {
    await start({
      debtTerms: { acc_card_cashback: { paidInFull: true }, acc_card_travel: { paidInFull: true } },
    });
    await renderScreen(<DebtsScreen />);
    expect(text('payoff-notes')).toContain('Cards you pay in full are left out.');
    expect(text('payoff-notes')).not.toContain('Not counted yet');
    expect(screen.getAllByText(/Paid in full each month/)).toHaveLength(2);
  });

  it('says what would be here when there is nothing', async () => {
    await start({}, (d) => ({ ...d, accounts: d.accounts.filter((a) => a.type === 'checking') }));
    await renderScreen(<DebtsScreen />);
    expect(screen.getByTestId('debts-empty')).toBeTruthy();
  });
});

describe('under the bills on Recurring', () => {
  const Shown = () => <DebtsDue debts={useDebts()} />;

  it('shows a card with its date, and leaves a loan to its bill', async () => {
    await start();
    await renderScreen(<Shown />);
    expect(screen.getByTestId('debt-due-acc_card_cashback')).toBeTruthy();
    expect(screen.getByText('Due Nov 27')).toBeTruthy();
    expect(screen.getByText('at least')).toBeTruthy();
    expect(screen.queryByTestId('debt-due-acc_auto_loan')).toBeNull();
    await press('debts-due-plan');
    expect(goTo).toHaveBeenCalledWith('/networth/debts');
    await press('debt-due-acc_card_cashback');
    expect(goTo).toHaveBeenLastCalledWith('/accounts/acc_card_cashback');
  });

  it('is not there without due dates', async () => {
    await start({}, (d) => ({
      ...d,
      accounts: d.accounts.map((a) => ({ ...a, nextPaymentDue: null })),
    }));
    await renderScreen(<Shown />);
    expect(screen.queryByTestId('debts-due')).toBeNull();
  });
});
