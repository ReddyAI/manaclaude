import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Pass } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import * as Brightness from 'expo-brightness';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, held, json, settle } from '../../../data/backend/__tests__/helpers';
import { setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { PassDetailScreen } from '../PassDetailScreen';
import { PassesScreen } from '../PassesScreen';
import { getPassesState, loadPasses, resetPassesForTests, savePass } from '../passesStore';
import { pickDate } from '../../../design/components/__tests__/pickDate';

const mockParams = { id: 'pass_gc' };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useIsFocused: () => true,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('expo-brightness', () => ({
  getBrightnessAsync: jest.fn(async () => 0.4),
  setBrightnessAsync: jest.fn(async () => {}),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => {}),
  deactivateKeepAwake: jest.fn(async () => {}),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../passEdit', () => ({
  ...jest.requireActual('../passEdit'),
  newId: (prefix: string) => `${prefix}_test_new`,
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

/** The gift cards and passes screens against a stand-in Worker. All data is invented. */

const NOW = new Date('2026-12-14T12:00:00');
const card: Pass = {
  id: 'pass_gc',
  kind: 'gift_card',
  name: 'Invented bookshop card',
  merchant: 'Invented Books',
  currency: 'USD',
  startingBalance: 5_000,
  entries: [{ id: 'e1', date: '2026-11-02', amount: -1_250, note: 'Paperbacks' }],
  code: '6006491234567890',
  codeFormat: 'code128',
  expiresOn: '2027-01-05',
  notes: null,
  archived: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
};
const gym: Pass = {
  ...card,
  id: 'pass_gym',
  kind: 'membership',
  name: 'Invented gym',
  merchant: null,
  currency: null,
  startingBalance: null,
  entries: [],
  code: 'https://gym.example.test/m/0042',
  codeFormat: 'qr',
  expiresOn: '2028-06-30',
  createdAt: '2026-10-01T00:00:00.000Z',
};
const oldTicket: Pass = {
  ...gym,
  id: 'pass_old',
  kind: 'ticket',
  name: 'Invented concert',
  code: null,
  codeFormat: 'none',
  expiresOn: '2026-09-01',
  archived: true,
  createdAt: '2026-08-01T00:00:00.000Z',
};

const LIST = 'GET /v1/passes';
const PUT = (id: string) => `PUT /v1/passes/${id}`;
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const type = async (id: string, text: string) => {
  await fireEvent.changeText(screen.getByTestId(id), text);
};
const text = (id: string) => screen.getByTestId(id).props.children as string;

let backend: ReturnType<typeof fakeBackend>;
function worker(handlers: Parameters<typeof fakeBackend>[0] = {}) {
  backend = fakeBackend({
    [LIST]: () => json(200, { passes: [card, gym, oldTicket] }),
    'PUT /v1/passes/pass_gc': (call) =>
      json(200, { pass: { ...card, ...(call.body as object) }, created: false }),
    'DELETE /v1/passes/pass_gc': () => json(200, { deleted: true }),
    ...handlers,
  });
  return backend;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetPassesForTests();
  mockParams.id = 'pass_gc';
  setFinance(createSampleData());
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
});
afterEach(() => backend?.restore());

describe('the list of passes', () => {
  it('asks for the backend when it is not set, and sends nothing', async () => {
    worker();
    setBackendConfigForTests({ token: '' });
    await renderScreen(<PassesScreen now={NOW} />);
    expect(screen.getByTestId('passes-no-backend')).toBeTruthy();
    expect(screen.getByText('Gift cards and passes are kept on your backend.')).toBeTruthy();
    expect(screen.getByLabelText('Set it up')).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it('groups active passes by kind, with balances and expiry, and keeps archived ones aside', async () => {
    worker();
    await renderScreen(<PassesScreen now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('pass-pass_gc')).toBeTruthy());
    expect(backend.sent(LIST)[0]!.token).toBe('Bearer demo-token');
    expect(screen.getByText('Gift cards')).toBeTruthy();
    expect(screen.getByText('Memberships')).toBeTruthy();
    expect(screen.getByText('$37.50')).toBeTruthy();
    // 22 days left: shown as a warning (the tone itself is tested in passEdit).
    expect(text('pass-expiry-pass_gc')).toBe('Expires Jan 5, 2027, in 22 days');
    expect(text('pass-expiry-pass_gym')).toBe('Expires Jun 30, 2028');
    expect(screen.queryByTestId('pass-balance-pass_gym')).toBeNull();
    expect(screen.queryByTestId('pass-pass_old')).toBeNull();

    await press('passes-archived-toggle');
    expect(text('pass-expiry-pass_old')).toBe('Expired Sep 1, 2026');
    await fireEvent.press(screen.getByLabelText('Invented gym'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/passes/[id]',
      params: { id: 'pass_gym' },
    });
  });

  it('says when there are none, and when the backend is too old for passes', async () => {
    worker({ [LIST]: () => json(200, { passes: [] }) });
    const empty = await renderScreen(<PassesScreen now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('passes-empty')).toBeTruthy());
    await empty.unmount();
    backend.restore();

    resetPassesForTests();
    worker({ [LIST]: () => json(404, { error: 'not_found', message: 'Not found.' }) });
    await renderScreen(<PassesScreen now={NOW} />);
    await waitFor(() =>
      expect(text('passes-error')).toBe(
        'Your backend does not keep gift cards and passes yet. Deploy the latest backend to use them.',
      ),
    );
  });

  it('adds a gift card: it shows at once and is saved whole under its own id', async () => {
    const answer = held();
    worker({ [PUT('pass_test_new')]: () => answer.promise });
    await renderScreen(<PassesScreen now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('pass-pass_gc')).toBeTruthy());
    await press('passes-add');
    await type('pass-name', 'Invented cafe card');
    await type('pass-merchant', 'Invented Cafe');
    await type('pass-code', '778899');
    await type('pass-balance', '20');
    await pickDate('pass-expires', '2027-12-31');
    await press('pass-save');
    expect(backend.sent(PUT('pass_test_new'))[0]!.body).toEqual({
      kind: 'gift_card',
      name: 'Invented cafe card',
      merchant: 'Invented Cafe',
      currency: 'USD',
      startingBalance: 2_000,
      entries: [],
      code: '778899',
      codeFormat: 'code128',
      expiresOn: '2027-12-31',
      notes: null,
      archived: false,
    });
    // On the list before the Worker answers.
    expect(screen.getByTestId('pass-pass_test_new')).toBeTruthy();
    const saved = { ...card, id: 'pass_test_new', name: 'Invented cafe card' };
    await act(async () => {
      answer.release(201, { pass: saved, created: true });
      await settle();
    });
    expect(getPassesState().passes!.find((p) => p.id === 'pass_test_new')).toEqual(saved);
  });

  it('takes a refused save back off the list and says why', async () => {
    worker({
      [PUT('pass_test_new')]: () =>
        json(400, { error: 'invalid_body', message: 'name: Too long.' }),
    });
    await renderScreen(<PassesScreen now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('pass-pass_gc')).toBeTruthy());
    await press('passes-add');
    await press('pass-kind-loyalty');
    await type('pass-name', 'Invented points');
    await type('pass-code', 'LOY-1');
    await press('pass-save');
    await waitFor(() => expect(text('pass-problem')).toBe('Not saved. name: Too long.'));
    expect(screen.queryByTestId('pass-pass_test_new')).toBeNull();
  });

  it("drops one backend's list when the backend changes", async () => {
    const late = held();
    worker({ [LIST]: () => late.promise });
    const load = loadPasses();
    await act(async () => setBackendConfigForTests({ url: 'https://other.demo.test' }));
    late.release(200, { passes: [card] });
    await load;
    await settle();
    expect(getPassesState()).toMatchObject({ passes: null, loading: false, error: null });
  });
});

describe('one pass', () => {
  async function open(id = 'pass_gc') {
    mockParams.id = id;
    await renderScreen(<PassDetailScreen now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('pass-code-text')).toBeTruthy());
  }

  it('shows the barcode and its number for the cashier, and what is left', async () => {
    worker();
    await open();
    expect(screen.getByTestId('pass-barcode')).toBeTruthy();
    expect(text('pass-code-text')).toBe('6006491234567890');
    expect(screen.getByTestId('pass-left').props.children).toBe('$37.50');
    expect(text('pass-expiry')).toBe('Expires Jan 5, 2027, in 22 days');
    expect(screen.getByText('Paperbacks')).toBeTruthy();
  });

  it('shows a QR code for a pass that has one', async () => {
    worker();
    await open('pass_gym');
    expect(screen.getByTestId('pass-qr')).toBeTruthy();
    expect(screen.queryByTestId('pass-left')).toBeNull();
  });

  it('draws the kind of barcode the card carries', async () => {
    const shop: Pass = { ...card, code: '4006381333931', codeKind: 'ean13' };
    worker({ [LIST]: () => json(200, { passes: [shop] }) });
    await open();
    await waitFor(() => expect(screen.getByTestId('pass-ean13')).toBeTruthy());
    expect(screen.getByLabelText('EAN-13 barcode for 4006381333931')).toBeTruthy();
    expect(screen.queryByTestId('pass-barcode')).toBeNull();
  });

  it('falls back to the closest kind when the right one cannot be drawn', async () => {
    const odd: Pass = { ...card, code: '12', codeKind: 'ean13' };
    worker({ [LIST]: () => json(200, { passes: [odd] }) });
    await open();
    await waitFor(() => expect(screen.getByTestId('pass-barcode')).toBeTruthy());
    expect(text('pass-closest')).toBe(
      "The EAN-13 barcode couldn't be drawn, so this is the closest kind. If the scanner doesn't read it, show the number.",
    );
  });

  it('turns the screen up and keeps it on while the code shows, and puts both back', async () => {
    worker();
    mockParams.id = 'pass_gc';
    const page = await renderScreen(<PassDetailScreen now={NOW} />);
    await waitFor(() => expect(Brightness.setBrightnessAsync).toHaveBeenCalledWith(1));
    await waitFor(() => expect(activateKeepAwakeAsync).toHaveBeenCalledWith('pass'));
    await page.unmount();
    await waitFor(() => expect(Brightness.setBrightnessAsync).toHaveBeenLastCalledWith(0.4));
    await waitFor(() => expect(deactivateKeepAwake).toHaveBeenCalledWith('pass'));
  });

  it('leaves the brightness alone for a pass with nothing to scan', async () => {
    worker({ [LIST]: () => json(200, { passes: [{ ...gym, codeFormat: 'none' }] }) });
    await open('pass_gym');
    expect(screen.queryByTestId('pass-qr')).toBeNull();
    expect(Brightness.setBrightnessAsync).not.toHaveBeenCalled();
  });

  it('records a spend: the balance drops at once and the whole pass is saved', async () => {
    const answer = held();
    worker({ [PUT('pass_gc')]: () => answer.promise });
    await open();
    await press('pass-spend');
    await type('entry-amount', '7.50');
    await type('entry-note', 'Invented notebook');
    await press('entry-save');
    expect(screen.getByTestId('pass-left').props.children).toBe('$30.00');
    const sent = backend.sent(PUT('pass_gc'))[0]!.body as Pass;
    expect(sent.entries).toEqual([
      card.entries[0],
      { id: 'ent_test_new', date: '2026-12-14', amount: -750, note: 'Invented notebook' },
    ]);
    expect(sent).not.toHaveProperty('id');
    await act(async () => {
      answer.release(200, { pass: { ...card, entries: sent.entries }, created: false });
      await settle();
    });
    expect(screen.getByTestId('pass-left').props.children).toBe('$30.00');
  });

  it('puts the balance back and says why when the backend refuses a top-up', async () => {
    worker({
      [PUT('pass_gc')]: () =>
        json(409, {
          error: 'pass_balance_negative',
          message: 'That would take the balance below 0.',
        }),
    });
    await open();
    await press('pass-add-money');
    await type('entry-amount', '10');
    await press('entry-save');
    await waitFor(() =>
      expect(text('pass-problem')).toBe('Not saved. That would take the balance below 0.'),
    );
    expect(screen.getByTestId('pass-left').props.children).toBe('$37.50');
  });

  it('will not record a spend larger than the balance', async () => {
    worker();
    await open();
    await press('pass-spend');
    await type('entry-amount', '40');
    await press('entry-save');
    expect(screen.getByText('That is more than is left on the card.')).toBeTruthy();
    expect(backend.sent(PUT('pass_gc'))).toHaveLength(0);
  });

  it('archives a pass', async () => {
    worker();
    await open();
    await press('pass-archive');
    expect((backend.sent(PUT('pass_gc'))[0]!.body as Pass).archived).toBe(true);
    expect(text('pass-facts')).toBe('Gift card · Invented Books · Archived');
  });

  it('deletes only on the second tap', async () => {
    worker();
    await open();
    await press('pass-delete');
    expect(screen.getByText('Delete for good')).toBeTruthy();
    expect(backend.sent('DELETE /v1/passes/pass_gc')).toHaveLength(0);
    await press('pass-delete');
    expect(backend.sent('DELETE /v1/passes/pass_gc')).toHaveLength(1);
    expect(router.replace).toHaveBeenCalledWith('/passes');
    expect(getPassesState().passes!.map((p) => p.id)).toEqual(['pass_gym', 'pass_old']);
  });
});

describe('a backend from before kinds of barcode', () => {
  const code = '4006381333931';
  const scanned: Pass = { ...card, code, codeKind: 'ean13' };
  const { codeKind: _none, ...plain } = scanned;
  const body = (pass: Pass) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = pass;
    return rest;
  };
  const refuse = (call: { body?: unknown }) =>
    'codeKind' in (call.body as object)
      ? json(400, { error: 'invalid_body', message: 'body: Unrecognized key: "codeKind"' })
      : json(200, { pass: plain, created: false });

  beforeEach(() => AsyncStorage.clear());

  it('gets the pass without the kind, which stays on this device', async () => {
    worker({ [LIST]: () => json(200, { passes: [plain] }), [PUT('pass_gc')]: refuse });
    await loadPasses();
    expect(await savePass('pass_gc', body(scanned))).toMatchObject({ codeKind: 'ean13' });
    expect(backend.sent(PUT('pass_gc'))).toHaveLength(2);
    expect(getPassesState().passes![0]).toMatchObject({ codeKind: 'ean13' });
    // The next save goes out once, without it.
    await savePass('pass_gc', { ...body(scanned), name: 'Renamed' });
    expect(backend.sent(PUT('pass_gc'))).toHaveLength(3);
    expect(backend.sent(PUT('pass_gc'))[2]!.body).not.toHaveProperty('codeKind');

    // Opening the app again reads the kind back.
    resetPassesForTests();
    await loadPasses();
    expect(getPassesState().passes![0]).toMatchObject({ codeKind: 'ean13' });
    await settle();
    expect(backend.sent(PUT('pass_gc'))).toHaveLength(3);
  });

  it('gets the kind once it can keep it, and the device forgets it', async () => {
    worker({ [LIST]: () => json(200, { passes: [plain] }), [PUT('pass_gc')]: refuse });
    await loadPasses();
    await savePass('pass_gc', body(scanned));
    backend.restore();

    resetPassesForTests();
    let kept: string | null = null;
    worker({
      [LIST]: () => json(200, { passes: [{ ...plain, codeKind: kept }] }),
      [PUT('pass_gc')]: (call) => {
        kept = (call.body as Pass).codeKind ?? null;
        return json(200, { pass: { ...plain, codeKind: kept }, created: false });
      },
    });
    await loadPasses();
    await waitFor(() => expect(kept).toBe('ean13'));
    await waitFor(async () =>
      expect(await AsyncStorage.getItem('passbook.passCodeKinds')).toContain('"kinds":{}'),
    );
  });

  it('does not bring back a kind for another code', async () => {
    worker({ [LIST]: () => json(200, { passes: [plain] }), [PUT('pass_gc')]: refuse });
    await loadPasses();
    await savePass('pass_gc', body(scanned));
    backend.restore();
    resetPassesForTests();
    worker({ [LIST]: () => json(200, { passes: [{ ...plain, code: '778899' }] }) });
    await loadPasses();
    expect(getPassesState().passes![0]!.codeKind).toBeUndefined();
  });
});
