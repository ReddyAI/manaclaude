import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import type { FinanceDataset, Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { held, json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { useLookups } from '../../../data/selectors';
import { getFinance } from '../../../data/store';
import { pickColor } from '../../planning/goalEdit';
import { ActionEditor } from '../../rules/ActionEditor';
import { newAction, type ActionDraft } from '../../rules/rules';
import { TransactionDetailSheet } from '../../transactions/TransactionDetailSheet';
import { goLive } from '../../transactions/__tests__/live';

jest.mock('../actions', () => ({
  ...jest.requireActual('../actions'),
  newTagId: () => 'tag_test_new',
}));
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

/** Making a tag from a transaction or a rule. All data is invented. */

const PUT = 'PUT /v1/tags/tag_test_new';
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};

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

const pick = (data: FinanceDataset) =>
  data.transactions.find(
    (x: Transaction) => x.amount < 0 && !x.transferLinkId && !x.isSplitParent && !x.splitParentId,
  )!;

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

async function openEdit(data: FinanceDataset, handlers: Parameters<typeof goLive>[1]) {
  const t = pick(data);
  backend = await goLive(data, {
    ...handlers,
    [`PATCH /v1/transactions/${t.id}`]: (c) =>
      json(200, { transaction: { ...t, ...(c.body as object), userEditedFields: ['tagIds'] } }),
  });
  await render(<Detail id={t.id} />);
  await press('edit-transaction');
  return t;
}

describe('a new tag from a transaction', () => {
  it('makes it with one PUT, picks it, and the transaction saves with it', async () => {
    const data = createSampleData();
    const t = await openEdit(data, {
      [PUT]: (c) =>
        json(201, { tag: { id: 'tag_test_new', ...(c.body as object) }, created: true }),
    });
    await fireEvent.changeText(screen.getByTestId('edit-new-tag-name'), '  Trip 2027 ');
    await press('edit-new-tag-add');
    expect(backend!.sent(PUT)).toHaveLength(1);
    expect(backend!.sent(PUT)[0]!.body).toEqual({ name: 'Trip 2027', color: pickColor(data.tags) });
    expect(getFinance().tags.find((x) => x.id === 'tag_test_new')?.name).toBe('Trip 2027');
    expect(screen.getByTestId('edit-tag-tag_test_new').props.accessibilityState?.selected).toBe(
      true,
    );
    await press('edit-save');
    await waitFor(() => expect(backend!.sent(`PATCH /v1/transactions/${t.id}`)).toHaveLength(1));
    expect(backend!.sent(`PATCH /v1/transactions/${t.id}`)[0]!.body).toMatchObject({
      tagIds: expect.arrayContaining(['tag_test_new']),
    });
  });

  it('picks the tag that already has the name, in any case, and sends nothing', async () => {
    const data = createSampleData();
    await openEdit(data, {});
    await fireEvent.changeText(screen.getByTestId('edit-new-tag-name'), 'REIMBURSABLE');
    await press('edit-new-tag-add');
    expect(backend!.sent(PUT)).toHaveLength(0);
    expect(screen.getByTestId('edit-tag-tag_reimbursable').props.accessibilityState?.selected).toBe(
      true,
    );
  });

  it('a name made on another device meanwhile: loads it and picks it', async () => {
    const data = createSampleData();
    let loads = 0;
    const withTag = {
      ...data,
      tags: [...data.tags, { id: 'tag_other', name: 'Trip', color: 'c2' as const }],
    };
    await openEdit(data, {
      [PUT]: () =>
        json(409, { error: 'tag_exists', message: 'A tag with this name already exists.' }),
      'GET /v1/dataset': () => {
        loads += 1;
        return json(200, loads === 1 ? data : withTag);
      },
    });
    await fireEvent.changeText(screen.getByTestId('edit-new-tag-name'), 'Trip');
    await press('edit-new-tag-add');
    await waitFor(() =>
      expect(screen.getByTestId('edit-tag-tag_other').props.accessibilityState?.selected).toBe(
        true,
      ),
    );
  });

  it('a lost answer keeps the request; Try again sends the same, and one tag results', async () => {
    const data = createSampleData();
    const lost = held();
    let calls = 0;
    await openEdit(data, {
      [PUT]: (c) => {
        calls += 1;
        return calls === 1
          ? lost.promise
          : json(200, { tag: { id: 'tag_test_new', ...(c.body as object) }, created: false });
      },
    });
    await fireEvent.changeText(screen.getByTestId('edit-new-tag-name'), 'Trip');
    await fireEvent.press(screen.getByTestId('edit-new-tag-add'));
    await act(async () => {
      lost.fail();
      await settle();
    });
    expect(screen.getByTestId('edit-new-tag-unsure')).toHaveTextContent(
      /doesn't know whether "Trip" was made/,
    );
    await press('edit-new-tag-retry');
    expect(backend!.sent(PUT)).toHaveLength(2);
    expect(backend!.sent(PUT)[1]!.body).toEqual(backend!.sent(PUT)[0]!.body);
    expect(getFinance().tags.filter((x) => x.name === 'Trip')).toHaveLength(1);
  });
});

describe('a new tag from a rule', () => {
  it('makes it and sets it as the tag of the rule action', async () => {
    backend = await goLive(createSampleData(), {
      [PUT]: (c) =>
        json(201, { tag: { id: 'tag_test_new', ...(c.body as object) }, created: true }),
    });
    const seen: ActionDraft[] = [];
    function Host() {
      const [draft, setDraft] = useState<ActionDraft>(newAction('add_tag'));
      return (
        <ActionEditor
          draft={draft}
          index={0}
          taken={[]}
          problem={null}
          onChange={(d) => {
            seen.push(d);
            setDraft(d);
          }}
          onRemove={() => {}}
        />
      );
    }
    await render(<Host />);
    await fireEvent.changeText(screen.getByTestId('act-0-new-tag-name'), 'Work');
    await press('act-0-new-tag-add');
    expect(seen.at(-1)).toMatchObject({ type: 'add_tag', tagId: 'tag_test_new' });
    expect(screen.getByTestId('act-0-tag-tag_test_new')).toBeTruthy();
  });
});
