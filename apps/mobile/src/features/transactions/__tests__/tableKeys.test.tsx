import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { useLookups } from '../../../data/selectors';
import { getFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { isTextEntry, moveHighlight, tableKeyAction, TABLE_SHORTCUTS } from '../tableKeys';
import { TransactionsTable } from '../TransactionsTable';
import { resetFinance } from './helpers';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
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

describe('table shortcut keys', () => {
  it('map each key to its action', () => {
    expect(tableKeyAction({ key: 'j' })).toBe('down');
    expect(tableKeyAction({ key: 'ArrowDown' })).toBe('down');
    expect(tableKeyAction({ key: 'k' })).toBe('up');
    expect(tableKeyAction({ key: 'ArrowUp' })).toBe('up');
    expect(tableKeyAction({ key: 'Enter' })).toBe('open');
    expect(tableKeyAction({ key: 'x' })).toBe('toggle');
    expect(tableKeyAction({ key: 'r' })).toBe('review');
    expect(tableKeyAction({ key: 'c' })).toBe('category');
    expect(tableKeyAction({ key: '/' })).toBe('search');
    expect(tableKeyAction({ key: 'Escape' })).toBe('escape');
    expect(tableKeyAction({ key: '?' })).toBe('help');
    expect(tableKeyAction({ key: 'q' })).toBeNull();
    expect(tableKeyAction({ key: 'J' })).toBeNull();
  });

  it('leave the browser its own shortcuts', () => {
    expect(tableKeyAction({ key: 'r', ctrlKey: true })).toBeNull();
    expect(tableKeyAction({ key: 'c', metaKey: true })).toBeNull();
    expect(tableKeyAction({ key: 'j', altKey: true })).toBeNull();
  });

  it('stay out of text fields', () => {
    const input = { tagName: 'INPUT' };
    expect(isTextEntry(input)).toBe(true);
    expect(isTextEntry({ tagName: 'textarea' })).toBe(true);
    expect(isTextEntry({ tagName: 'SELECT' })).toBe(true);
    expect(isTextEntry({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextEntry({ tagName: 'DIV' })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
    expect(tableKeyAction({ key: 'j', target: input })).toBeNull();
    expect(tableKeyAction({ key: 'Escape', target: input })).toBeNull();
    expect(tableKeyAction({ key: 'j', target: { tagName: 'BODY' } })).toBe('down');
  });

  it('let Enter press a focused button instead of opening a row', () => {
    const button = {
      tagName: 'DIV',
      getAttribute: (n: string) => (n === 'role' ? 'button' : null),
    };
    expect(tableKeyAction({ key: 'Enter', target: button })).toBeNull();
    expect(tableKeyAction({ key: 'Enter', target: { tagName: 'BUTTON' } })).toBeNull();
    expect(tableKeyAction({ key: 'j', target: button })).toBe('down');
  });

  it('move the highlight one row, starting at an end and stopping at the ends', () => {
    expect(moveHighlight(null, 1, 5)).toBe(0);
    expect(moveHighlight(null, -1, 5)).toBe(4);
    expect(moveHighlight(2, 1, 5)).toBe(3);
    expect(moveHighlight(2, -1, 5)).toBe(1);
    expect(moveHighlight(4, 1, 5)).toBe(4);
    expect(moveHighlight(0, -1, 5)).toBe(0);
    expect(moveHighlight(9, 1, 5)).toBe(0);
    expect(moveHighlight(null, 1, 0)).toBeNull();
  });

  it('are all listed in the help', () => {
    expect(TABLE_SHORTCUTS.map((s) => s.keys)).toEqual([
      'j / ↓',
      'k / ↑',
      'Enter',
      'x',
      'r',
      'c',
      '/',
      'Esc',
      '?',
    ]);
  });
});

describe('the desktop table with a keyboard', () => {
  const g = globalThis as { document?: unknown };
  const realDocument = g.document;
  let doc: EventTarget;
  let restoreOs: (() => void) | null = null;

  const press = async (key: string) => {
    const e = new Event('keydown', { cancelable: true });
    Object.assign(e, { key, ctrlKey: false, metaKey: false, altKey: false });
    await act(async () => {
      doc.dispatchEvent(e);
    });
    return e.defaultPrevented;
  };

  beforeEach(() => {
    resetFinance();
    doc = new EventTarget();
    g.document = doc;
    const replaced = jest.replaceProperty(Platform, 'OS', 'web');
    restoreOs = () => replaced.restore();
  });
  afterEach(() => {
    restoreOs?.();
    g.document = realDocument;
  });

  async function renderTable(onOpen = jest.fn(), onFocusSearch = jest.fn(), shortcuts = true) {
    const txns = getFinance()
      .transactions.filter((t) => !t.reviewed && !t.transferLinkId && !t.isSplitParent)
      .slice(0, 3);
    function Table() {
      const lookups = useLookups();
      return (
        <TransactionsTable
          transactions={txns}
          lookups={lookups}
          onOpen={onOpen}
          onFocusSearch={onFocusSearch}
          shortcuts={shortcuts}
        />
      );
    }
    await renderScreen(<Table />);
    return { txns, onOpen, onFocusSearch };
  }
  const lit = (t: Transaction) => screen.getByTestId(`txn-${t.id}`).props.accessibilityState;
  const reviewed = (id: string) => getFinance().transactions.find((t) => t.id === id)?.reviewed;

  it('moves a highlight with j and k and opens it with Enter', async () => {
    const { txns, onOpen } = await renderTable();
    expect(txns.length).toBe(3);
    const [a, b] = txns as [Transaction, Transaction, Transaction];
    expect(await press('Enter')).toBe(false);
    expect(await press('j')).toBe(true);
    expect(lit(a)).toEqual({ selected: true });
    await press('ArrowDown');
    expect(lit(a)).toEqual({ selected: false });
    expect(lit(b)).toEqual({ selected: true });
    await press('j');
    await press('j');
    await press('k');
    expect(lit(b)).toEqual({ selected: true });
    await press('Enter');
    expect(onOpen).toHaveBeenCalledWith(b);
  });

  it('selects with x, marks the selection reviewed with r and clears it with Escape', async () => {
    const { txns } = await renderTable();
    const [a, b] = txns as [Transaction, Transaction, Transaction];
    await press('j');
    await press('x');
    await press('j');
    await press('x');
    expect(screen.getByTestId('table-selected').props.children).toBe('2 selected');
    await press('r');
    expect(reviewed(a.id)).toBe(true);
    expect(reviewed(b.id)).toBe(true);
    expect(reviewed(txns[2]!.id)).toBe(false);
    expect(await press('Escape')).toBe(true);
    expect(screen.queryByTestId('table-selected')).toBeNull();
    expect(await press('Escape')).toBe(true);
    expect(lit(b)).toEqual({ selected: false });
    expect(await press('Escape')).toBe(false);
  });

  it('marks the highlighted row reviewed with r, and back with r again', async () => {
    const { txns } = await renderTable();
    const a = txns[0]!;
    await press('j');
    await press('r');
    expect(reviewed(a.id)).toBe(true);
    await press('r');
    expect(reviewed(a.id)).toBe(false);
  });

  it('changes the category with c, searches with / and lists the keys with ?', async () => {
    const { txns, onFocusSearch } = await renderTable();
    const a = txns[0]!;
    expect(await press('c')).toBe(false);
    await press('j');
    await press('c');
    const other = getFinance().categories.find(
      (c) => c.kind === 'expense' && !c.archived && c.id !== a.categoryId,
    )!;
    await fireEvent.press(screen.getByTestId(`category-${other.id}`));
    const after = getFinance().transactions.find((t) => t.id === a.id)!;
    expect(after.categoryId).toBe(other.id);
    expect(after.categorySource).toBe('user');

    await press('/');
    expect(onFocusSearch).toHaveBeenCalledTimes(1);

    await press('?');
    expect(screen.getByText('Show these shortcuts')).toBeTruthy();
    // The help covers the table: other keys wait until it closes.
    expect(await press('j')).toBe(false);
    expect(await press('Escape')).toBe(true);
  });

  it('ignores keys while switched off, as under the detail sheet', async () => {
    const { onOpen } = await renderTable(jest.fn(), jest.fn(), false);
    expect(await press('j')).toBe(false);
    expect(await press('Enter')).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
