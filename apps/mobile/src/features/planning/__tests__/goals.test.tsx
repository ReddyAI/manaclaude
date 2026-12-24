import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DEFAULT_SETTINGS, type Goal } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { held, json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goLive } from '../../transactions/__tests__/live';
import { checkGoal, draftFromGoal, goalAccounts, newGoalDraft, pickColor } from '../goalEdit';
import { PlanningScreen } from '../PlanningScreen';
import { renderScreen } from './helpers';
import { pickDate } from '../../../design/components/__tests__/pickDate';

jest.mock('../goalEdit', () => ({
  ...jest.requireActual('../goalEdit'),
  newGoalId: () => 'goal_test_new',
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

/** Making, changing and deleting goals in Planning. All data is invented. */

const sample = createSampleData({ today: '2026-11-05' });
const emergency = sample.goals.find((g) => g.id === 'goal_emergency')!;

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(async () => {
  await act(() => {
    setFinance(sample);
    updateSettings({ ...DEFAULT_SETTINGS, planning: undefined });
  });
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

describe('the goal form', () => {
  it('turns what was typed into the goal to save', () => {
    const draft = {
      ...newGoalDraft('INR', []),
      name: '  Car  ',
      kind: 'purchase' as const,
      target: '6,50,000',
      targetDate: '2028-03-31',
      progress: '1,25,000.50',
    };
    expect(checkGoal(draft)).toEqual({
      body: {
        name: 'Car',
        kind: 'purchase',
        targetAmount: 65_000_000,
        currency: 'INR',
        targetDate: '2028-03-31',
        accountIds: [],
        manualProgress: 12_500_050,
        color: 'c1',
      },
      problems: {},
    });
  });

  it('uses the accounts instead of a typed amount when some are chosen', () => {
    const draft = {
      ...newGoalDraft('USD', []),
      name: 'Fund',
      target: '100',
      accountIds: ['acc_savings', 'acc_savings'],
      progress: 'ignored',
    };
    expect(checkGoal(draft).body).toMatchObject({
      accountIds: ['acc_savings'],
      manualProgress: null,
      targetDate: null,
    });
  });

  it('says what to fix', () => {
    const bad = checkGoal({
      ...newGoalDraft('USD', []),
      name: ' ',
      target: '0',
      targetDate: '2027-02-30',
      progress: '-5',
    });
    expect(bad.body).toBeNull();
    expect(bad.problems).toEqual({
      name: 'Give the goal a name.',
      target: 'The target has to be more than 0.',
      targetDate: 'Pick a date, or leave it empty.',
      progress: 'Progress cannot be below 0.',
    });
    expect(checkGoal({ ...newGoalDraft('USD', []), name: 'x', target: 'ten' }).problems).toEqual({
      target: 'Enter a plain amount, for example 15000.',
    });
    expect(checkGoal({ ...newGoalDraft('USD', []), name: 'x', target: '' }).problems).toEqual({
      target: 'Enter the amount you are aiming for.',
    });
    // An empty amount so far is 0, not an error.
    expect(checkGoal({ ...newGoalDraft('USD', []), name: 'x', target: '5' }).body).toMatchObject({
      manualProgress: 0,
    });
  });

  it('fills the form from a saved goal and gives back the same goal', () => {
    for (const goal of sample.goals) {
      const { id, ...rest } = goal;
      expect(checkGoal(draftFromGoal(goal)).body).toEqual({
        ...rest,
        manualProgress: goal.accountIds.length > 0 ? null : (goal.manualProgress ?? 0),
      });
      expect(id).toMatch(/^goal_/);
    }
  });

  it('picks an unused colour, makes ids the backend accepts, and lists assets before debts', () => {
    expect(pickColor([{ color: 'c1' }, { color: 'c2' }])).toBe('c3');
    const real = jest.requireActual<typeof import('../goalEdit')>('../goalEdit').newGoalId;
    expect(real()).toMatch(/^goal_[a-z0-9]{24}$/);
    expect(real(() => 0)).toBe(`goal_${'a'.repeat(24)}`);
    const order = goalAccounts(sample.accounts).map((a) => a.type);
    const firstDebt = order.findIndex((t) => ['credit_card', 'loan', 'mortgage'].includes(t));
    expect(
      order.slice(firstDebt).every((t) => ['credit_card', 'loan', 'mortgage'].includes(t)),
    ).toBe(true);
  });

  it('offers the accounts that suit the kind of goal, and keeps the ones picked', () => {
    const types = (...args: Parameters<typeof goalAccounts>) =>
      new Set(goalAccounts(...args).map((a) => a.type));
    const debts = types(sample.accounts, 'debt_payoff');
    expect(debts).toContain('credit_card');
    expect(debts).toContain('loan');
    expect(debts).not.toContain('savings');
    const saving = types(sample.accounts, 'savings');
    expect(saving).toContain('savings');
    expect(saving).toContain('brokerage');
    expect(saving).not.toContain('credit_card');
    expect(saving).not.toContain('vehicle');
    const loan = sample.accounts.find((a) => a.type === 'loan')!;
    expect(goalAccounts(sample.accounts, 'savings', [loan.id])).toContainEqual(loan);
  });
});

describe('goals on the backend', () => {
  const NEW_ID = 'goal_test_new';
  const PUT_NEW = `PUT /v1/goals/${NEW_ID}`;
  const PUT_EMERGENCY = 'PUT /v1/goals/goal_emergency';
  const saved = (body: Omit<Goal, 'id'>, id = NEW_ID) => ({ goal: { id, ...body }, created: true });

  async function openNew() {
    await renderScreen(<PlanningScreen />);
    await press('goal-add');
    await type('goal-name', 'Invented car');
    await type('goal-target', '20000');
    await pickDate('goal-date', '2028-06-30');
    await type('goal-progress', '1500');
  }

  it('adds a goal with one PUT under an id made once, and shows it', async () => {
    backend = await goLive(sample, {
      [PUT_NEW]: (c) => json(201, saved(c.body as Omit<Goal, 'id'>)),
    });
    await openNew();
    await press('goal-save');
    expect(backend.sent(PUT_NEW)).toHaveLength(1);
    expect(backend.sent(PUT_NEW)[0]!.body).toEqual({
      name: 'Invented car',
      kind: 'savings',
      targetAmount: 2_000_000,
      currency: 'USD',
      targetDate: '2028-06-30',
      accountIds: [],
      manualProgress: 150_000,
      color: expect.stringMatching(/^c\d+$/),
    });
    expect(getFinance().goals.find((g) => g.id === NEW_ID)?.name).toBe('Invented car');
    expect(screen.getByTestId(`goal-${NEW_ID}`)).toBeTruthy();
  });

  it('a lost answer keeps the request; Try again sends the identical one', async () => {
    const lost = held();
    let calls = 0;
    backend = await goLive(sample, {
      [PUT_NEW]: (c) => {
        calls += 1;
        return calls === 1
          ? lost.promise
          : json(200, { ...saved(c.body as Omit<Goal, 'id'>), created: false });
      },
    });
    await openNew();
    await fireEvent.press(screen.getByTestId('goal-save'));
    await fireEvent.press(screen.getByTestId('goal-save'));
    await act(async () => {
      lost.fail();
      await settle();
    });
    expect(backend.sent(PUT_NEW)).toHaveLength(1);
    expect(screen.getByTestId('goal-unsure')).toHaveTextContent(
      /doesn't know whether the goal was saved/,
    );
    expect(screen.queryByTestId('goal-save')).toBeNull();
    expect(getFinance().goals.some((g) => g.id === NEW_ID)).toBe(false);
    await press('goal-retry');
    expect(backend.sent(PUT_NEW)).toHaveLength(2);
    expect(backend.sent(PUT_NEW)[1]!.body).toEqual(backend.sent(PUT_NEW)[0]!.body);
    expect(getFinance().goals.filter((g) => g.id === NEW_ID)).toHaveLength(1);
  });

  it('changes a goal: the form starts from it and sends the whole goal', async () => {
    backend = await goLive(sample, {
      [PUT_EMERGENCY]: (c) =>
        json(200, { ...saved(c.body as Omit<Goal, 'id'>, 'goal_emergency'), created: false }),
    });
    await renderScreen(<PlanningScreen />);
    await press('goal-edit-goal_emergency');
    expect(screen.getByTestId('goal-name').props.value).toBe(emergency.name);
    await type('goal-target', '45000');
    await press('goal-save');
    expect(backend.sent(PUT_EMERGENCY)[0]!.body).toEqual({
      name: emergency.name,
      kind: emergency.kind,
      targetAmount: 4_500_000,
      currency: emergency.currency,
      targetDate: emergency.targetDate,
      accountIds: emergency.accountIds,
      manualProgress: null,
      color: emergency.color,
    });
    expect(getFinance().goals.find((g) => g.id === 'goal_emergency')?.targetAmount).toBe(4_500_000);
  });

  it('deletes only after a second tap', async () => {
    backend = await goLive(sample, {
      'DELETE /v1/goals/goal_emergency': () => json(200, { deleted: true }),
    });
    await renderScreen(<PlanningScreen />);
    await press('goal-edit-goal_emergency');
    await press('goal-delete');
    expect(backend.sent('DELETE /v1/goals/goal_emergency')).toHaveLength(0);
    expect(screen.getByTestId('goal-delete-confirm')).toBeTruthy();
    await press('goal-delete');
    expect(backend.sent('DELETE /v1/goals/goal_emergency')).toHaveLength(1);
    expect(getFinance().goals.some((g) => g.id === 'goal_emergency')).toBe(false);
    await waitFor(() => expect(screen.queryByTestId('goal-goal_emergency')).toBeNull());
  });

  it("shows the backend's refusal and keeps the form; a pause is a refusal, not a lost answer", async () => {
    backend = await goLive(sample, {
      [PUT_NEW]: () =>
        json(503, {
          error: 'maintenance',
          message: 'Maintenance is on. Reads remain available; try writes later.',
        }),
    });
    await openNew();
    await press('goal-save');
    expect(screen.queryByTestId('goal-unsure')).toBeNull();
    expect(screen.getByTestId('goal-problem')).toHaveTextContent(
      'Not saved. Maintenance is on. Reads remain available; try writes later.',
    );
    expect(screen.getByTestId('goal-save')).toBeTruthy();
  });

  it('sends nothing until the form is right', async () => {
    backend = await goLive(sample, {});
    await renderScreen(<PlanningScreen />);
    await press('goal-add');
    await press('goal-save');
    expect(backend.sent(PUT_NEW)).toHaveLength(0);
    expect(screen.getByText('Give the goal a name.')).toBeTruthy();
  });

  it('with sample data on screen, keeps the goal on this phone and sends nothing', async () => {
    setBackendConfigForTests({ url: '', token: '' });
    await renderScreen(<PlanningScreen />);
    await press('goal-add');
    expect(screen.getByTestId('goal-local')).toBeTruthy();
    await type('goal-name', 'Invented trip');
    await type('goal-target', '3000');
    await press('goal-save');
    expect(getFinance().goals.some((g) => g.name === 'Invented trip')).toBe(true);
  });
});
