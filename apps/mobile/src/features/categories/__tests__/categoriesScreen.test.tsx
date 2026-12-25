import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Category } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, held, json, settle } from '../../../data/backend/__tests__/helpers';
import { canSaveToBackend } from '../../../data/backend/sync';
import { getFinance, setFinance } from '../../../data/store';
import { categoriesStore } from '../actions';
import { CategoriesScreen } from '../CategoriesScreen';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../data/backend/sync', () => ({
  canSaveToBackend: jest.fn(() => true),
  scheduleRefresh: jest.fn(),
  refreshDataset: jest.fn(async () => true),
}));
const live = canSaveToBackend as jest.Mock;

/** Invented categories in the shape GET /v1/categories sends; the groups are the sample data's. */
const cat = (id: string, name: string, patch: Partial<Category> = {}): Category => ({
  id,
  name,
  groupId: 'grp_food',
  kind: 'expense',
  icon: 'utensils',
  color: 'c2',
  excludeFromBudget: false,
  archived: false,
  order: 10,
  ...patch,
});
const LIST: Category[] = [
  cat('cat_groceries', 'Groceries', { order: 10 }),
  cat('cat_dining', 'Dining out', { order: 20 }),
  cat('cat_coffee', 'Coffee', { order: 30 }),
  cat('cat_old', 'Snacks', { archived: true, order: 40 }),
  cat('cat_pay', 'Paycheck', { groupId: 'grp_income', kind: 'income', order: 0 }),
];

const GET = 'GET /v1/categories';
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
let backend: ReturnType<typeof fakeBackend>;

/** A Worker that lists LIST and answers PATCH and POST the way the route does. */
function worker(extra: Parameters<typeof fakeBackend>[0] = {}) {
  const store = new Map(LIST.map((c) => [c.id, { ...c }]));
  const patch = (id: string) => (call: { body: unknown }) => {
    const next = { ...store.get(id)!, ...(call.body as Partial<Category>) };
    store.set(id, next);
    return json(200, { category: next });
  };
  backend = fakeBackend({
    [GET]: () => json(200, { categories: [...store.values()] }),
    'POST /v1/categories': (call) =>
      json(201, {
        category: { id: 'cat_new', archived: false, order: 999, ...(call.body as object) },
      }),
    ...Object.fromEntries(LIST.map((c) => [`PATCH /v1/categories/${c.id}`, patch(c.id)])),
    'POST /v1/category-groups/grp_food/reorder': (call) => {
      const ids = (call.body as { ids: string[] }).ids;
      ids.forEach((id, i) => store.set(id, { ...store.get(id)!, order: i }));
      return json(200, { ids });
    },
    ...extra,
  });
  return backend;
}

async function open() {
  await render(<CategoriesScreen />);
  await waitFor(() => expect(screen.getByTestId('category-row-cat_groceries')).toBeTruthy());
}

/** A sheet that saved slides away and is gone. */
const closed = (sheet: string) =>
  waitFor(() => expect(screen.queryByTestId(sheet)).toBeNull(), { timeout: 3000 });

beforeEach(() => {
  jest.clearAllMocks();
  live.mockReturnValue(true);
  categoriesStore.reset();
  const data = createSampleData();
  setFinance({ ...data, categories: LIST });
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
});
afterEach(() => backend?.restore());

describe('categories screen', () => {
  it('asks for the backend first and sends nothing without one', async () => {
    worker();
    setBackendConfigForTests({ url: '', token: '' });
    await render(<CategoriesScreen />);
    expect(screen.getByText('Set up the backend first')).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it("lists the backend's categories by group, in order, with the archived ones apart", async () => {
    worker();
    await open();
    expect(backend.sent(GET)).toHaveLength(1);
    const food = screen.getByTestId('category-group-grp_food');
    expect(food).toBeTruthy();
    expect(screen.getByTestId('category-group-grp_income')).toBeTruthy();
    expect(screen.getByTestId('category-archived')).toBeTruthy();
    expect(screen.getByTestId('category-restore-cat_old')).toBeTruthy();
    // The arrows show only while the order is being changed.
    expect(screen.queryByTestId('category-up-cat_dining')).toBeNull();
    await press('categories-order');
    expect(screen.queryByTestId('category-up-cat_old')).toBeNull();
    // First and last of a group cannot move further.
    expect(screen.getByTestId('category-up-cat_groceries').props.accessibilityState.disabled).toBe(
      true,
    );
    expect(screen.getByTestId('category-down-cat_coffee').props.accessibilityState.disabled).toBe(
      true,
    );
  });

  it('renames with a PATCH holding only the trimmed name, and pickers see it', async () => {
    worker();
    await open();
    await press('category-row-cat_dining');
    await fireEvent.changeText(screen.getByTestId('category-name'), '  Restaurants ');
    await press('category-save');
    await closed('category-sheet');
    const sent = backend.sent('PATCH /v1/categories/cat_dining');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ name: 'Restaurants' });
    expect(categoriesStore.get().value!.find((c) => c.id === 'cat_dining')!.name).toBe(
      'Restaurants',
    );
    expect(getFinance().categories.find((c) => c.id === 'cat_dining')!.name).toBe('Restaurants');
  });

  it('does not send a name the group already has', async () => {
    worker();
    await open();
    await press('category-row-cat_dining');
    await fireEvent.changeText(screen.getByTestId('category-name'), 'coffee');
    expect(screen.getByText('This group already has "Coffee".')).toBeTruthy();
    expect(screen.getByTestId('category-save').props.accessibilityState.disabled).toBe(true);
    await press('category-save');
    expect(backend.sent('PATCH /v1/categories/cat_dining')).toHaveLength(0);
  });

  it('saves everything changed on the sheet with one PATCH, and nothing else', async () => {
    worker();
    await open();
    await press('category-row-cat_dining');
    // Nothing to save yet.
    expect(screen.getByTestId('category-save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('category-name'), 'Restaurants');
    await press('category-edit-color-c5');
    await press('category-edit-group-grp_lifestyle');
    await press('category-budget');
    await press('category-save');
    await closed('category-sheet');
    const sent = backend.sent('PATCH /v1/categories/cat_dining');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({
      name: 'Restaurants',
      color: 'c5',
      groupId: 'grp_lifestyle',
      excludeFromBudget: true,
    });
  });

  it('keeps the sheet and what was typed when the backend refuses a change', async () => {
    worker({
      'PATCH /v1/categories/cat_dining': () =>
        json(409, {
          error: 'duplicate_category',
          message: 'Choose a distinct name in this group.',
        }),
    });
    await open();
    await press('category-row-cat_dining');
    await fireEvent.changeText(screen.getByTestId('category-name'), 'Restaurants');
    await press('category-save');
    await waitFor(() => expect(screen.getByTestId('category-sheet-problem')).toBeTruthy());
    expect(screen.getByTestId('category-name').props.value).toBe('Restaurants');
    expect(getFinance().categories.find((c) => c.id === 'cat_dining')!.name).toBe('Dining out');
  });

  it('starts from what is saved when a category is opened again', async () => {
    worker();
    await open();
    await press('category-row-cat_dining');
    await fireEvent.changeText(screen.getByTestId('category-name'), 'Typed, not saved');
    await fireEvent.press(screen.getByLabelText('Close'));
    await closed('category-sheet');
    await press('category-row-cat_dining');
    expect(screen.getByTestId('category-name').props.value).toBe('Dining out');
  });

  it('leaves a category out of budgets, archives it and brings it back', async () => {
    worker();
    await open();
    await press('category-row-cat_coffee');
    await press('category-budget');
    expect(backend.sent('PATCH /v1/categories/cat_coffee')).toHaveLength(0);
    await press('category-save');
    await waitFor(() =>
      expect(backend.sent('PATCH /v1/categories/cat_coffee')[0]?.body).toEqual({
        excludeFromBudget: true,
      }),
    );
    await closed('category-sheet');
    await press('category-row-cat_coffee');
    await press('category-archive');
    await waitFor(() => expect(screen.getByTestId('category-restore-cat_coffee')).toBeTruthy());
    expect(backend.sent('PATCH /v1/categories/cat_coffee')[1]!.body).toEqual({ archived: true });
    expect(getFinance().categories.find((c) => c.id === 'cat_coffee')!.archived).toBe(true);
    await press('category-restore-cat_coffee');
    await waitFor(() => expect(screen.queryByTestId('category-restore-cat_coffee')).toBeNull());
    expect(screen.getByTestId('category-row-cat_coffee')).toBeTruthy();
    expect(backend.sent('PATCH /v1/categories/cat_coffee')[2]!.body).toEqual({ archived: false });
  });

  it('moves a category with one reorder call naming the whole group', async () => {
    worker();
    await open();
    await press('categories-order');
    await press('category-down-cat_groceries');
    await waitFor(() =>
      expect(screen.getByTestId('category-up-cat_dining').props.accessibilityState.disabled).toBe(
        true,
      ),
    );
    const sent = backend.sent('POST /v1/category-groups/grp_food/reorder');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({
      ids: ['cat_dining', 'cat_groceries', 'cat_coffee', 'cat_old'],
    });
    expect(backend.calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('says the list changed when a reorder meets a 409, and loads it again', async () => {
    worker({
      'POST /v1/category-groups/grp_food/reorder': () =>
        json(409, { error: 'reorder_changed', message: 'The list changed.' }),
    });
    await open();
    await press('categories-order');
    await press('category-down-cat_groceries');
    await waitFor(() => expect(screen.getByTestId('categories-problem')).toBeTruthy());
    expect(
      screen.getByText(/The list changed on your backend meanwhile, so nothing moved/),
    ).toBeTruthy();
    await waitFor(() => expect(backend.sent(GET)).toHaveLength(2));
  });

  it('changes the colour and icon with one PATCH', async () => {
    worker();
    await open();
    await press('category-row-cat_dining');
    await press('category-edit-icon-coffee');
    await press('category-edit-color-c5');
    await press('category-save');
    await closed('category-sheet');
    expect(backend.sent('PATCH /v1/categories/cat_dining')[0]!.body).toEqual({
      color: 'c5',
      icon: 'coffee',
    });
  });

  it('moves a category to another group, with the kind when the group is of another kind', async () => {
    worker();
    await open();
    await press('category-row-cat_coffee');
    await press('category-edit-group-grp_lifestyle');
    expect(screen.queryByTestId('category-edit-kind')).toBeNull();
    await press('category-save');
    await closed('category-sheet');
    expect(backend.sent('PATCH /v1/categories/cat_coffee')[0]!.body).toEqual({
      groupId: 'grp_lifestyle',
    });
    await press('category-row-cat_coffee');
    await press('category-edit-group-grp_income');
    expect(screen.getByTestId('category-edit-kind')).toBeTruthy();
    await press('category-save');
    await waitFor(() => expect(backend.sent('PATCH /v1/categories/cat_coffee')).toHaveLength(2));
    expect(backend.sent('PATCH /v1/categories/cat_coffee')[1]!.body).toEqual({
      groupId: 'grp_income',
      kind: 'income',
    });
  });

  it('deletes an unused category once it is confirmed, and shows a refusal', async () => {
    worker({
      'DELETE /v1/categories/cat_coffee': () => json(200, { deleted: true }),
      'DELETE /v1/categories/cat_dining': () =>
        json(409, { error: 'category_in_use', message: 'This category is still used.' }),
    });
    await open();
    await press('category-row-cat_dining');
    await press('category-delete');
    expect(screen.getByTestId('category-delete-ask')).toBeTruthy();
    expect(backend.sent('DELETE /v1/categories/cat_dining')).toHaveLength(0);
    await press('category-delete-confirm');
    await waitFor(() => expect(screen.getByTestId('category-sheet-problem')).toBeTruthy());
    expect(screen.getByText('This category is still used.')).toBeTruthy();
    await press('category-row-cat_coffee');
    await press('category-delete');
    await press('category-delete-confirm');
    await waitFor(() => expect(screen.queryByTestId('category-row-cat_coffee')).toBeNull());
    expect(getFinance().categories.some((c) => c.id === 'cat_coffee')).toBe(false);
  });

  it('adds a category to an existing group with exactly what POST takes', async () => {
    worker();
    await open();
    await press('category-add');
    await fireEvent.changeText(screen.getByTestId('category-add-name'), ' Bakery ');
    await press('category-add-group-grp_food');
    expect(screen.getByTestId('category-add-kind').props.children).toBe(
      'Kind: Spending, as the group.',
    );
    await press('category-add-icon-coffee');
    await press('category-add-budget');
    await press('category-add-save');
    await waitFor(() => expect(screen.getByTestId('category-row-cat_new')).toBeTruthy());
    const sent = backend.sent('POST /v1/categories');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({
      name: 'Bakery',
      groupId: 'grp_food',
      kind: 'expense',
      icon: 'coffee',
      color: 'c1',
      excludeFromBudget: true,
      order: 31,
    });
    expect(getFinance().categories.some((c) => c.id === 'cat_new')).toBe(true);
  });

  it('adds once for a fast double tap', async () => {
    worker();
    await open();
    await press('category-add');
    await fireEvent.changeText(screen.getByTestId('category-add-name'), 'Bakery');
    await press('category-add-group-grp_food');
    await act(async () => {
      fireEvent.press(screen.getByTestId('category-add-save'));
      fireEvent.press(screen.getByTestId('category-add-save'));
    });
    await waitFor(() => expect(screen.getByTestId('category-row-cat_new')).toBeTruthy());
    expect(backend.sent('POST /v1/categories')).toHaveLength(1);
  });

  it('offers no adding while the data on screen is not this backend’s', async () => {
    worker();
    live.mockReturnValue(false);
    await open();
    await press('category-add');
    expect(screen.getByTestId('category-add-not-loaded')).toBeTruthy();
    expect(screen.queryByTestId('category-add-save')).toBeNull();
  });

  it('does not change sample data when a change is saved', async () => {
    worker();
    live.mockReturnValue(false);
    await open();
    await press('category-row-cat_dining');
    await fireEvent.changeText(screen.getByTestId('category-name'), 'Restaurants');
    await press('category-save');
    await closed('category-sheet');
    expect(backend.sent('PATCH /v1/categories/cat_dining')).toHaveLength(1);
    expect(getFinance().categories.find((c) => c.id === 'cat_dining')!.name).toBe('Dining out');
  });

  it('drops the list when the backend changes, and ignores an answer for the old one', async () => {
    const slow = held();
    let n = 0;
    worker({
      [GET]: () => {
        n += 1;
        return n === 1 ? slow.promise : json(200, { categories: [cat('cat_other', 'Bakery')] });
      },
    });
    await render(<CategoriesScreen />);
    await act(async () => {
      setBackendConfigForTests({ url: 'https://other.demo.test', token: 'other-token' });
      await settle();
    });
    await waitFor(() => expect(screen.getByTestId('category-row-cat_other')).toBeTruthy());
    await act(async () => {
      slow.release(200, { categories: LIST });
      await settle();
    });
    expect(screen.queryByTestId('category-row-cat_groceries')).toBeNull();
    expect(categoriesStore.get().value!.map((c) => c.id)).toEqual(['cat_other']);
    expect(backend.sent(GET)[1]!.token).toBe('Bearer other-token');
  });
});

describe('merging categories', () => {
  it('offers only active categories of the same kind, and merges once it is confirmed', async () => {
    worker({
      'POST /v1/categories/cat_coffee/merge': () =>
        json(200, {
          merged: true,
          transactions: 4,
          budgets: 2,
          budgetsDropped: 1,
          rules: 1,
          recurring: 0,
          receipts: 0,
        }),
    });
    await open();
    await press('category-row-cat_coffee');
    await press('category-merge');
    expect(screen.getByTestId('category-cat_dining')).toBeTruthy();
    expect(screen.getByTestId('category-cat_groceries')).toBeTruthy();
    // Archived, income and itself are not offered.
    expect(screen.queryByTestId('category-cat_old')).toBeNull();
    expect(screen.queryByTestId('category-cat_pay')).toBeNull();
    expect(screen.queryByTestId('category-cat_coffee')).toBeNull();
    await press('category-cat_dining');
    expect(backend.sent('POST /v1/categories/cat_coffee/merge')).toHaveLength(0);
    expect(screen.getByTestId('category-merge-ask')).toHaveTextContent(
      /^Merge "Coffee" into "Dining out"\?/,
    );
    await press('category-merge-confirm');
    await waitFor(() => expect(screen.getByTestId('categories-merged')).toBeTruthy());
    expect(backend.sent('POST /v1/categories/cat_coffee/merge')[0]!.body).toEqual({
      into: 'cat_dining',
    });
    expect(screen.getByTestId('categories-merged')).toHaveTextContent(
      'Merged "Coffee" into "Dining out": 4 transactions, 2 budgets and 1 rule moved. 1 budget was dropped: "Dining out" had one that month in another currency.',
    );
    expect(categoriesStore.get().value?.some((c) => c.id === 'cat_coffee')).toBe(false);
  });

  it("shows the backend's refusal and keeps the category", async () => {
    worker({
      'POST /v1/categories/cat_coffee/merge': () =>
        json(400, {
          error: 'merge_kind',
          message: 'Only categories of the same kind can be merged.',
        }),
    });
    await open();
    await press('category-row-cat_coffee');
    await press('category-merge');
    await press('category-cat_dining');
    await press('category-merge-confirm');
    await waitFor(() =>
      expect(screen.getByTestId('category-sheet-problem')).toHaveTextContent(
        'Only categories of the same kind can be merged.',
      ),
    );
    expect(categoriesStore.get().value?.some((c) => c.id === 'cat_coffee')).toBe(true);
  });
});

describe('tags', () => {
  it('lists the tags and deletes one once it is confirmed', async () => {
    worker({
      'DELETE /v1/tags/tag_tax': () => json(200, { deleted: true, transactions: 3, rules: 1 }),
    });
    await open();
    expect(screen.getByTestId('tag-row-tag_tax')).toBeTruthy();
    await press('tag-row-tag_tax');
    await press('tag-delete');
    expect(screen.getByTestId('tag-delete-ask')).toBeTruthy();
    expect(backend.sent('DELETE /v1/tags/tag_tax')).toHaveLength(0);
    await press('tag-delete-confirm');
    await waitFor(() =>
      expect(screen.getByTestId('tags-notice')).toHaveTextContent(
        'Deleted "Tax" from 3 transactions and 1 rule.',
      ),
    );
  });

  it('merges one tag into another', async () => {
    worker({
      'POST /v1/tags/tag_india_trip/merge': () =>
        json(200, { merged: true, transactions: 2, rules: 0 }),
    });
    await open();
    await press('tag-row-tag_india_trip');
    await press('tag-merge-target-tag_reimbursable');
    expect(backend.sent('POST /v1/tags/tag_india_trip/merge')).toHaveLength(0);
    await press('tag-merge-confirm');
    await waitFor(() => expect(screen.getByTestId('tags-notice')).toBeTruthy());
    expect(backend.sent('POST /v1/tags/tag_india_trip/merge')[0]!.body).toEqual({
      into: 'tag_reimbursable',
    });
    expect(screen.getByTestId('tags-notice')).toHaveTextContent(
      'Merged "India trip" into "Reimbursable": 2 transactions and 0 rules changed.',
    );
  });

  it('renames a tag, and refuses a name another tag has', async () => {
    worker({
      'PUT /v1/tags/tag_tax': (c) =>
        json(200, { tag: { id: 'tag_tax', ...(c.body as object) }, created: false }),
    });
    await open();
    await press('tag-row-tag_tax');
    await act(() => fireEvent.changeText(screen.getByTestId('tag-name'), 'reimbursable'));
    expect(screen.getByText(/is already a tag/)).toBeTruthy();
    expect(screen.getByTestId('tag-save').props.accessibilityState.disabled).toBe(true);
    await act(() => fireEvent.changeText(screen.getByTestId('tag-name'), 'Taxes 2026'));
    await press('tag-save');
    await waitFor(() =>
      expect(screen.getByTestId('tags-notice')).toHaveTextContent('Renamed to "Taxes 2026".'),
    );
    expect(backend.sent('PUT /v1/tags/tag_tax')[0]!.body).toEqual({
      name: 'Taxes 2026',
      color: 'c9',
    });
    expect(getFinance().tags.find((t) => t.id === 'tag_tax')?.name).toBe('Taxes 2026');
  });
});

describe('category groups', () => {
  it('adds a group with its kind and a name no other group of that kind has', async () => {
    worker({
      'POST /v1/category-groups': (call) =>
        json(201, { group: { id: 'grp_new', order: 9, ...(call.body as object) } }),
    });
    await open();
    await press('group-add');
    await fireEvent.changeText(screen.getByTestId('group-name'), 'food');
    await press('group-save');
    expect(screen.getByText('There is already a group called "Food".')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('group-name'), ' Pets ');
    await press('group-save');
    await waitFor(() => expect(backend.sent('POST /v1/category-groups')).toHaveLength(1));
    expect(backend.sent('POST /v1/category-groups')[0]!.body).toEqual({
      name: 'Pets',
      kind: 'expense',
    });
  });

  it('renames a group, moves it, and deletes only an empty one', async () => {
    worker({
      'PATCH /v1/category-groups/grp_transport': (call) =>
        json(200, {
          group: { id: 'grp_transport', kind: 'expense', order: 3, ...(call.body as object) },
        }),
      'POST /v1/category-groups/reorder': (call) => json(200, call.body),
      'DELETE /v1/category-groups/grp_transport': () => json(200, { deleted: true }),
    });
    await open();
    // Food has categories; Transport has none in this list.
    expect(screen.queryByTestId('group-delete-grp_food')).toBeNull();
    await press('group-rename-grp_transport');
    await fireEvent.changeText(screen.getByTestId('group-name'), 'Getting around');
    await press('group-save');
    await waitFor(() =>
      expect(backend.sent('PATCH /v1/category-groups/grp_transport')[0]?.body).toEqual({
        name: 'Getting around',
      }),
    );
    await press('categories-order');
    await press('group-up-grp_transport');
    await waitFor(() => expect(backend.sent('POST /v1/category-groups/reorder')).toHaveLength(1));
    expect(backend.sent('POST /v1/category-groups/reorder')[0]!.body).toEqual({
      ids: [
        'grp_income',
        'grp_housing',
        'grp_transport',
        'grp_food',
        'grp_lifestyle',
        'grp_health',
        'grp_financial',
        'grp_transfers',
      ],
    });
    await press('categories-order');
    await press('group-delete-grp_transport');
    await waitFor(() =>
      expect(backend.sent('DELETE /v1/category-groups/grp_transport')).toHaveLength(1),
    );
  });
});
