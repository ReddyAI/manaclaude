import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { AppState } from 'react-native';
import type { McpClientSummary } from '@manaclaude/shared';
import { fakeBackend, json } from '../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { AskClaude } from '../AskClaude';
import { assistantsStore, claudeIn } from '../connected';

jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const TEXT = 'Split the Costco run & tell me 50% of it?';
const ALL = `${TEXT}\n\nUse my Passbook connector for this.`;

beforeEach(() => jest.clearAllMocks());

it('opens Claude with the words, and copies them in case it opens empty', async () => {
  const onAsked = jest.fn();
  await render(<AskClaude text={`  ${TEXT} `} onAsked={onAsked} testID="claude" />);
  await fireEvent.press(screen.getByTestId('claude'));
  await waitFor(() => expect(onAsked).toHaveBeenCalledTimes(1));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(ALL, undefined);
  const url = new URL(jest.mocked(Linking.openURL).mock.calls[0]![0]);
  expect(url.origin + url.pathname).toBe('https://claude.ai/new');
  expect([...url.searchParams]).toEqual([['q', ALL]]);
  expect(screen.getByTestId('claude-note')).toHaveTextContent(/paste it if Claude opens empty/);
});

it('stays here when something is missing', async () => {
  await render(<AskClaude text="" check={() => false} testID="claude" />);
  await fireEvent.press(screen.getByTestId('claude'));
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});

it('says so when nothing could open it, and copying failing is no reason to stop', async () => {
  const onAsked = jest.fn();
  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error('no clipboard'));
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no browser'));
  await render(<AskClaude text={TEXT} onAsked={onAsked} testID="claude" />);
  await fireEvent.press(screen.getByTestId('claude'));
  await waitFor(() =>
    expect(screen.getByTestId('claude-note')).toHaveTextContent(/could not be opened/),
  );
  expect(onAsked).not.toHaveBeenCalled();
});

describe('with a backend, which knows who was allowed in', () => {
  const entry = (patch: Partial<McpClientSummary> = {}): McpClientSummary => ({
    clientId: 'cl_1',
    name: 'Claude',
    redirectHosts: ['claude.ai'],
    registeredAt: '2026-12-01T10:00:00.000Z',
    connected: true,
    connectedAt: '2026-12-03T10:00:00.000Z',
    scopes: ['read'],
    ...patch,
  });
  let list: McpClientSummary[] = [];
  let comeBack: ((state: 'active') => void) | undefined;
  let backend: ReturnType<typeof fakeBackend>;
  const answers = (get: () => Response | Promise<Response>) => {
    backend = fakeBackend({ 'GET /v1/mcp/clients': get });
  };

  beforeEach(() => {
    list = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, on) => {
      comeBack = on as typeof comeBack;
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
    assistantsStore.reset();
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    answers(() => json(200, { clients: list }));
  });
  afterEach(() => {
    backend.restore();
    setBackendConfigForTests({ url: '', token: '' });
  });

  it('shows how to connect Claude first, and goes on once it was let in', async () => {
    await render(<AskClaude text={TEXT} testID="claude" />);
    await fireEvent.press(screen.getByTestId('claude'));
    await waitFor(() => expect(screen.getByText('Connect Claude first')).toBeTruthy());
    expect(Linking.openURL).not.toHaveBeenCalled();
    expect(screen.getByTestId('connect-claude-url')).toHaveTextContent('https://api.demo.test/mcp');
    await fireEvent.press(screen.getByTestId('connect-claude-open'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://claude.ai/customize/connectors');
    await fireEvent.press(screen.getByTestId('connect-claude-look'));
    await waitFor(() => expect(screen.getByTestId('connect-claude-not-yet')).toBeTruthy());
    // Back from Claude, where Allow was pressed.
    list = [entry()];
    await act(async () => comeBack?.('active'));
    await waitFor(() => expect(screen.getByText('Claude is connected')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('connect-claude-go'));
    await waitFor(() =>
      expect(jest.mocked(Linking.openURL).mock.calls.at(-1)![0]).toMatch(/^https:.*new[?]q=/),
    );
    expect(screen.getByTestId('claude-note')).toHaveTextContent(
      /allowed it into Passbook on Dec 3/,
    );
  });

  it('opens it anyway when that is wanted', async () => {
    list = [entry({ connected: false, connectedAt: null })];
    await render(<AskClaude text={TEXT} testID="claude" />);
    await fireEvent.press(screen.getByTestId('claude'));
    await waitFor(() => expect(screen.getByTestId('connect-claude-anyway')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('connect-claude-anyway'));
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledTimes(1));
  });

  it('opens it when nobody can tell', async () => {
    answers(() => json(503, { error: 'maintenance', message: 'Maintenance is on.' }));
    await render(<AskClaude text={TEXT} testID="claude" />);
    await fireEvent.press(screen.getByTestId('claude'));
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Connect Claude first')).toBeNull();
  });

  it('knows Claude by where it signs in from, and takes the last time', () => {
    const older = entry({
      clientId: 'old',
      name: 'Billionaire',
      connectedAt: '2026-11-01T00:00:00Z',
    });
    expect(claudeIn([older, entry()])?.clientId).toBe('cl_1');
    expect(claudeIn([entry({ redirectHosts: ['claude.ai.example'], name: 'Another' })])).toBeNull();
    expect(
      claudeIn([entry({ redirectHosts: ['www.perplexity.ai'], name: 'Perplexity' })]),
    ).toBeNull();
    expect(claudeIn([entry({ connected: false })])).toBeNull();
  });
});
