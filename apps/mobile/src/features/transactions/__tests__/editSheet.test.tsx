import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { FinanceDataset, Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { getBackendStatus, resetBackendForTests } from '../../../data/backend/sync';
import { useLookups } from '../../../data/selectors';
import { getFinance } from '../../../data/store';
import { TransactionDetailSheet } from '../TransactionDetailSheet';
import { goLive } from './live';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = false;
    create() {}
    write() {}
    delete() {}
    async text() {
      return '';
    }
  },
  Paths: { document: '/doc' },
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

function Detail({ id }: { id: string }) {
  const lookups = useLookups();
  return (
    <TransactionDetailSheet
      txn={lookups.transactionsById.get(id) ?? null}
      lookups={lookups}
      onClose={() => {}}
    />
  );
}

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const pick = (data: FinanceDataset, f: (t: Transaction) => boolean) => data.transactions.find(f)!;
let backend: Awaited<ReturnType<typeof goLive>>;

/** A Worker that answers PATCH like the route: the fields sent, each marked as edited. */
function patchHandler(data: FinanceDataset) {
  return (call: { path: string; body: unknown }) => {
    const id = call.path.split('/').pop()!;
    const t = data.transactions.find((x) => x.id === id)!;
    const body = call.body as Partial<Transaction>;
    return json(200, {
      transaction: {
        ...t,
        ...body,
        userEditedFields: [...new Set([...t.userEditedFields, ...Object.keys(body)])],
      },
    });
  };
}

afterEach(() => {
  backend?.restore();
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

describe('editing a transaction', () => {
  it('sends one PATCH with only the changed fields, and the screen shows them', async () => {
    const data = createSampleData();
    const t = pick(
      data,
      (x) => x.amount < 0 && !x.transferLinkId && !x.isSplitParent && !x.splitParentId,
    );
    backend = await goLive(data, { [`PATCH /v1/transactions/${t.id}`]: patchHandler(data) });
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    await fireEvent.changeText(screen.getByTestId('edit-name'), ' Team lunch ');
    await fireEvent.changeText(screen.getByTestId('edit-amount'), '42.50');
    await press('edit-tag-tag_reimbursable');
    await press('edit-excluded');
    await press('edit-save');
    await waitFor(() => expect(backend.sent(`PATCH /v1/transactions/${t.id}`)).toHaveLength(1));
    expect(backend.sent(`PATCH /v1/transactions/${t.id}`)[0]!.body).toEqual({
      name: 'Team lunch',
      amount: -42_50,
      tagIds: ['tag_reimbursable'],
      excluded: true,
    });
    const after = getFinance().transactions.find((x) => x.id === t.id)!;
    expect(after).toMatchObject({ name: 'Team lunch', amount: -42_50, excluded: true });
    expect(after.userEditedFields).toEqual(
      expect.arrayContaining(['name', 'amount', 'tagIds', 'excluded']),
    );
    expect(screen.getByText('Left out of reports')).toBeTruthy();
    expect(screen.getAllByText('Tags').length).toBeGreaterThan(1);
  });

  it('sends nothing when nothing changed, and nothing while a field is wrong', async () => {
    const data = createSampleData();
    const t = pick(data, (x) => !x.transferLinkId && !x.isSplitParent && !x.splitParentId);
    backend = await goLive(data, { [`PATCH /v1/transactions/${t.id}`]: patchHandler(data) });
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    expect(screen.getByTestId('edit-save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('edit-amount'), 'twelve');
    await press('edit-save');
    expect(screen.getByText('Type the amount as a number with at most 2 decimals.')).toBeTruthy();
    await settle();
    expect(backend.sent(`PATCH /v1/transactions/${t.id}`)).toHaveLength(0);
  });

  it('undoes the edit on screen when the backend refuses it', async () => {
    const data = createSampleData();
    const t = pick(data, (x) => !x.transferLinkId && !x.isSplitParent && !x.splitParentId);
    backend = await goLive(data, {
      [`PATCH /v1/transactions/${t.id}`]: () =>
        json(400, { error: 'bad_request', message: 'Undo the split before changing the amount.' }),
    });
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    await fireEvent.changeText(screen.getByTestId('edit-name'), 'Changed');
    await press('edit-save');
    await waitFor(() => expect(getBackendStatus().error).toMatch(/Not saved \(edit\)/));
    expect(getFinance().transactions.find((x) => x.id === t.id)!.name).toBe(t.name);
  });

  it('offers no amount or kind on a linked transfer', async () => {
    const data = createSampleData();
    const t = pick(data, (x) => x.transferLinkId !== null);
    backend = await goLive(data);
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    expect(screen.getByTestId('edit-amount-locked')).toBeTruthy();
    expect(screen.getByTestId('edit-kind-locked')).toBeTruthy();
    expect(screen.queryByTestId('edit-amount')).toBeNull();
  });

  it('offers only name and notes on a split whole', async () => {
    const data = createSampleData();
    const t = pick(data, (x) => !x.transferLinkId && !x.isSplitParent && !x.splitParentId);
    const whole = { ...t, isSplitParent: true };
    const withWhole = {
      ...data,
      transactions: data.transactions.map((x) => (x.id === t.id ? whole : x)),
    };
    backend = await goLive(withWhole);
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    expect(screen.getByTestId('edit-split-whole')).toBeTruthy();
    expect(screen.queryByTestId('edit-date')).toBeNull();
    expect(screen.queryByTestId('edit-excluded')).toBeNull();
    expect(screen.getByTestId('edit-notes')).toBeTruthy();
  });

  it('adds a note straight from the Notes row, with nothing else on the sheet', async () => {
    const data = createSampleData();
    const t = pick(
      data,
      (x) => !x.notes && !x.transferLinkId && !x.isSplitParent && !x.splitParentId,
    );
    backend = await goLive(data, { [`PATCH /v1/transactions/${t.id}`]: patchHandler(data) });
    await render(<Detail id={t.id} />);
    expect(screen.getByText('Add a note')).toBeTruthy();
    await press('change-notes');
    expect(screen.queryByTestId('edit-name')).toBeNull();
    expect(screen.queryByTestId('edit-tag-tag_reimbursable')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('edit-notes'), 'Split with a friend');
    await press('edit-save');
    await waitFor(() => expect(backend.sent(`PATCH /v1/transactions/${t.id}`)).toHaveLength(1));
    expect(backend.sent(`PATCH /v1/transactions/${t.id}`)[0]!.body).toEqual({
      notes: 'Split with a friend',
    });
    expect(screen.queryByText('Add a note')).toBeNull();
  });

  it('adds a tag straight from the Tags row', async () => {
    const data = createSampleData();
    const t = pick(
      data,
      (x) => x.tagIds.length === 0 && !x.transferLinkId && !x.isSplitParent && !x.splitParentId,
    );
    backend = await goLive(data, { [`PATCH /v1/transactions/${t.id}`]: patchHandler(data) });
    await render(<Detail id={t.id} />);
    expect(screen.getByText('Add a tag')).toBeTruthy();
    await press('change-tags');
    expect(screen.queryByTestId('edit-notes')).toBeNull();
    await press('edit-tag-tag_reimbursable');
    await press('edit-save');
    await waitFor(() => expect(backend.sent(`PATCH /v1/transactions/${t.id}`)).toHaveLength(1));
    expect(backend.sent(`PATCH /v1/transactions/${t.id}`)[0]!.body).toEqual({
      tagIds: ['tag_reimbursable'],
    });
  });

  it('shows the bank text only when it says more than the name', async () => {
    const data = createSampleData();
    const plain = (x: Transaction) => !x.transferLinkId && !x.isSplitParent && !x.splitParentId;
    const other = pick(data, (x) => plain(x) && x.rawName.toLowerCase() !== x.name.toLowerCase());
    const same = {
      ...pick(data, (x) => plain(x) && x.id !== other.id),
      name: 'Corner shop',
      rawName: 'CORNER SHOP',
    };
    backend = await goLive({
      ...data,
      transactions: data.transactions.map((x) => (x.id === same.id ? same : x)),
    });
    const view = await render(<Detail id={other.id} />);
    expect(screen.getByText('Bank text')).toBeTruthy();
    expect(screen.getByText(other.rawName)).toBeTruthy();
    await view.unmount();
    await render(<Detail id={same.id} />);
    expect(screen.queryByText('Bank text')).toBeNull();
  });

  it('says a field needs fixing next to Save, where the field may be out of view', async () => {
    const data = createSampleData();
    const t = pick(data, (x) => !x.transferLinkId && !x.isSplitParent && !x.splitParentId);
    backend = await goLive(data);
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    await fireEvent.changeText(screen.getByTestId('edit-amount'), 'twelve');
    expect(screen.queryByTestId('fields-to-fix')).toBeNull();
    await press('edit-save');
    expect(screen.getByTestId('fields-to-fix')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('edit-amount'), '12');
    expect(screen.queryByTestId('fields-to-fix')).toBeNull();
  });

  it('opens with what the transaction holds now, not a form left from before', async () => {
    const data = createSampleData();
    const t = pick(data, (x) => !x.transferLinkId && !x.isSplitParent && !x.splitParentId);
    backend = await goLive(data, { [`PATCH /v1/transactions/${t.id}`]: patchHandler(data) });
    await render(<Detail id={t.id} />);
    await press('edit-transaction');
    await fireEvent.changeText(screen.getByTestId('edit-name'), 'Typed but not saved');
    // Tapped beside the edit form, which lies over the transaction's own sheet.
    await fireEvent.press(screen.getAllByLabelText('Close').at(-1)!);
    await act(async () => settle());
    await press('edit-transaction');
    expect(screen.getByTestId('edit-name').props.value).toBe(t.name);
  });
});
