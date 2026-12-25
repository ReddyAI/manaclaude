import { act, fireEvent, screen } from '@testing-library/react-native';
import { NO_SHARING, type Transaction } from '@manaclaude/shared';
import { goBack, goTo } from '../../../navigation/navigate';
import { useLookups } from '../../../data/selectors';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { ReviewInbox } from '../../dashboard/cards/ReviewInbox';
import { useHome } from '../../dashboard/useHome';
import { BillScreen } from '../../recurring/BillScreen';
import { RecurringScreen } from '../../recurring/RecurringScreen';
import { TransactionDetailSheet } from '../../transactions/TransactionDetailSheet';
import { sharePurchase } from '../actions';
import { PersonScreen } from '../PersonScreen';
import { SharedCard } from '../SharedCard';
import { SharedCostsScreen } from '../SharedCostsScreen';
import {
  change,
  equally,
  incoming,
  now,
  owes,
  partsOf,
  PRIYA,
  purchase,
  SAM,
  withPeople,
} from './helpers';

import '@shopify/flash-list/jestSetup';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    navigate: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockParams,
  usePathname: () => '/shared',
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
const mockCopied: string[] = [];
jest.mock('../shareMessage', () => ({
  shareMessage: jest.fn(async (text: string) => {
    mockCopied.push(text);
    return 'copied';
  }),
}));

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);
const text = (id: string) => {
  const flat = (node: unknown): string =>
    Array.isArray(node)
      ? node.map(flat).join('')
      : typeof node === 'object' && node !== null
        ? flat((node as { children?: unknown }).children ?? '')
        : String(node ?? '');
  return flat(screen.getByTestId(id));
};

function Detail({ txn }: { txn: Transaction }) {
  return <TransactionDetailSheet txn={txn} lookups={useLookups()} onClose={() => {}} />;
}

beforeEach(() => {
  mockParams = {};
  mockCopied.length = 0;
  jest.clearAllMocks();
  withPeople();
});

describe('sharing from a purchase', () => {
  it('divides it with someone new and from then on by itself', async () => {
    const data = withPeople();
    // Nobody yet: the name field is open from the start.
    const { setFinance } = jest.requireActual('../../../data/store');
    await act(() => setFinance({ ...data, tags: [] }));
    const txn = purchase((t) => t.categoryId === 'cat_groceries');
    await renderScreen(<Detail txn={txn} />);
    await press('share-transaction');
    expect(screen.getByTestId('share-confirm').props.accessibilityState.disabled).toBe(true);
    await type('share-with-add-name', 'Jo');
    await press('share-with-add-add');
    const jo = getFinance().tags.find((t) => t.name === 'Jo')!;
    expect(jo.id).toMatch(/^tag_person_/);
    expect(screen.getByTestId(`share-gets-${jo.id}`)).toBeTruthy();
    await fireEvent(screen.getByTestId('share-always'), 'valueChange', true);
    await press('share-confirm');
    expect(partsOf(txn.id)).toHaveLength(2);
    expect(getSettings().sharing!.rules).toMatchObject([
      { on: 'shop', match: txn.name, since: txn.date },
    ]);
    // The sheet now says who pays what, and your part.
    expect(screen.getByTestId('shared-section')).toBeTruthy();
    expect(screen.getByTestId('shared-by-rule')).toBeTruthy();
    expect(screen.queryByTestId('split-children')).toBeNull();
  });

  it('puts all of it on one account when none of it is yours', async () => {
    const txn = purchase();
    await renderScreen(<Detail txn={txn} />);
    await press('share-transaction');
    await press(`share-with-${SAM.id}`);
    await press('share-with-me');
    expect(screen.getByTestId('share-all-for-one')).toBeTruthy();
    expect(screen.queryByTestId('share-always')).toBeNull();
    await press('share-confirm');
    expect(now(txn.id)).toMatchObject({ kind: 'transfer', tagIds: [SAM.id] });
    await press('share-take-off');
    expect(now(txn.id)).toMatchObject({ kind: 'regular', tagIds: [] });
  });

  it('changes a category on your part, and stops sharing', async () => {
    const txn = purchase((t) => t.categoryId === 'cat_groceries');
    sharePurchase(txn.id, equally(SAM));
    await renderScreen(<Detail txn={now(txn.id)} />);
    await press('change-category');
    await press('category-cat_dining');
    expect(partsOf(txn.id)[0]!.categoryId).toBe('cat_dining');
    expect(partsOf(txn.id)[1]!.categoryId).toBe('cat_transfer');
    await press('share-stop');
    expect(partsOf(txn.id)).toEqual([]);
    expect(now(txn.id).categoryId).toBe('cat_dining');
  });

  it('takes money that came in as someone paying you back', async () => {
    sharePurchase(purchase().id, equally(SAM));
    const paid = incoming('in1', 'Transfer from S RIVERA', 700);
    await renderScreen(<Detail txn={paid} />);
    await press('paid-back');
    await press(`paid-back-${SAM.id}`);
    expect(now(paid.id)).toMatchObject({ kind: 'transfer', tagIds: [SAM.id] });
    expect(getSettings().sharing!.paysAs[SAM.id]).toEqual(['rivera']);
  });
});

describe('questions in the review queue', () => {
  function Inbox() {
    return <ReviewInbox queue={useHome().queue} lookups={useLookups()} onOpen={() => {}} />;
  }

  it('asks at a shop shared before, and one tap divides it', async () => {
    const before = purchase((t) => t.categoryId === 'cat_groceries' && t.reviewed);
    sharePurchase(before.id, equally(SAM));
    const next = incoming('new1', before.rawName, -4_000);
    await act(() => change(next.id, { name: before.name, categoryId: 'cat_groceries' }));
    await renderScreen(<Inbox />);
    expect(screen.getByText('Shared with Sam Rivera last time.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Share again'));
    expect(partsOf(next.id).map((p) => p.amount)).toEqual([-2_000, -2_000]);
    expect(now(next.id).reviewed).toBe(true);
  });

  it('asks nothing where nothing was shared', async () => {
    await renderScreen(<Inbox />);
    expect(screen.queryByText('Share again')).toBeNull();
  });
});

describe('the shared costs page', () => {
  it('starts with a name', async () => {
    const data = getFinance();
    const { setFinance } = jest.requireActual('../../../data/store');
    await act(() => setFinance({ ...data, tags: [] }));
    await renderScreen(<SharedCostsScreen />);
    expect(screen.getByTestId('shared-empty')).toBeTruthy();
    await type('shared-first-name', 'Jo');
    await press('shared-first-add');
    expect(screen.getByTestId('shared-people')).toBeTruthy();
    expect(text('shared-total')).toContain('Nobody owes anybody.');
  });

  it('lists who owes what and what is always shared, and changes or stops a choice', async () => {
    sharePurchase(purchase().id, equally(SAM));
    const rule = {
      id: 'share_1',
      on: 'shop' as const,
      match: 'Corner Market',
      split: equally(SAM),
      since: '2026-10-01',
    };
    updateSettings({ sharing: { ...NO_SHARING, rules: [rule] } });
    await renderScreen(<SharedCostsScreen />);
    expect(text('shared-total')).toContain('By Sam Rivera.');
    await press(`person-${SAM.id}`);
    expect(goTo).toHaveBeenCalledWith(`/shared/${SAM.id}`);
    await press('shared-rule-share_1');
    await press(`share-with-${PRIYA.id}`);
    await press('share-rule-save');
    expect(getSettings().sharing!.rules).toEqual([{ ...rule, split: equally(SAM, PRIYA) }]);
    await press('shared-rule-share_1');
    await press('share-rule-stop');
    expect(getSettings().sharing!.rules).toEqual([]);
  });

  it('shares everything on a card', async () => {
    await renderScreen(<SharedCostsScreen />);
    await press('shared-rule-add');
    expect(screen.getByTestId('share-rule-save').props.accessibilityState.disabled).toBe(true);
    const card = getFinance().accounts.find((a) => a.type === 'credit_card' && !a.hidden)!;
    await press(`share-rule-account-${card.id}`);
    await press(`share-with-${SAM.id}`);
    await press('share-rule-save');
    expect(getSettings().sharing!.rules).toMatchObject([
      { on: 'account', match: card.id, split: equally(SAM) },
    ]);
  });
});

describe('one person', () => {
  it('asks for the money, takes cash and something they paid', async () => {
    mockParams = { id: SAM.id };
    sharePurchase(purchase().id, equally(SAM));
    const owed = owes(SAM).USD!;
    await renderScreen(<PersonScreen />);
    await press('person-ask');
    expect(mockCopied[0]).toMatch(/^Hi Sam Rivera/);
    expect(screen.getByText('Copied')).toBeTruthy();

    await press('person-they-paid');
    await press('they-paid-save');
    expect(owes(SAM)).toEqual({ USD: owed });
    await type('they-paid-name', 'Taxi');
    await type('they-paid-amount', '1.00');
    await press('they-paid-category');
    await press('category-cat_rideshare');
    await press('they-paid-save');
    expect(owes(SAM)).toEqual({ USD: owed - 100 });

    await press('person-settle');
    // It opens with what is still open.
    expect(screen.getByTestId('settle-amount').props.value).toBe(((owed - 100) / 100).toFixed(2));
    await press('settle-save');
    expect(owes(SAM)).toEqual({});
    expect(screen.getByText('You and Sam Rivera are even')).toBeTruthy();
    expect(screen.queryByTestId('person-ask')).toBeNull();
  });

  it('keeps the names on their payments', async () => {
    mockParams = { id: SAM.id };
    await renderScreen(<PersonScreen />);
    await type('payer-name', 'S A RIVERA');
    await press('payer-add');
    expect(getSettings().sharing!.paysAs[SAM.id]).toEqual(['s a rivera']);
    await press('payer-remove-s a rivera');
    expect(getSettings().sharing!.paysAs).toEqual({});
  });

  it('can be renamed, and removed while there is nothing between you', async () => {
    mockParams = { id: PRIYA.id };
    await renderScreen(<PersonScreen />);
    await press('person-edit');
    await type('person-name', 'Sam Rivera');
    expect(screen.getByTestId('person-save').props.accessibilityState.disabled).toBe(true);
    await type('person-name', 'Priya N');
    await press('person-save');
    expect(getFinance().tags.find((t) => t.id === PRIYA.id)!.name).toBe('Priya N');
    await press('person-edit');
    await press('person-remove');
    await press('person-remove-confirm');
    expect(getFinance().tags.some((t) => t.id === PRIYA.id)).toBe(false);
    expect(screen.queryByTestId('person-missing')).toBeNull();
    expect(goBack).toHaveBeenCalledWith('/shared');
  });

  it('says when they are gone', async () => {
    mockParams = { id: 'tag_person_gone' };
    await renderScreen(<PersonScreen />);
    expect(screen.getByTestId('person-missing')).toBeTruthy();
  });
});

describe('elsewhere', () => {
  it('shows on Home only while something is open', async () => {
    const view = await renderScreen(<SharedCard />);
    expect(screen.queryByTestId('home-shared')).toBeNull();
    await act(() => {
      sharePurchase(purchase().id, equally(SAM));
    });
    expect(screen.getByTestId('home-shared')).toBeTruthy();
    await view.unmount();
  });

  it('shares a bill from its own page and counts your part of it', async () => {
    const rent = getFinance().recurring.find((r) => r.categoryId === 'cat_rent')!;
    const list = await renderScreen(<RecurringScreen />);
    const before = text('recurring-monthly');
    await list.unmount();
    mockParams = { id: rent.id };
    const page = await renderScreen(<BillScreen />);
    await press('bill-sharing');
    await press(`share-with-${SAM.id}`);
    await press('share-rule-save');
    const [rule] = getSettings().sharing!.rules;
    // Under the name its charges have, which is not what the bill is called.
    expect(rule).toMatchObject({ on: 'shop', split: equally(SAM) });
    expect(rule!.match).not.toBe(rent.name);
    expect(text('bill-mine')).toBe('Your part is $1,175.00');
    await page.unmount();
    await renderScreen(<RecurringScreen />);
    expect(text('recurring-monthly')).not.toBe(before);
  });
});
