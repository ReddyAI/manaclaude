import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { WorkerStatusResponse } from '@manaclaude/shared';
import * as Linking from 'expo-linking';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, json } from '../../../data/backend/__tests__/helpers';
import { StatusScreen } from '../StatusScreen';
import { checkUpdates } from '../updates';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('../updates', () => ({
  ...jest.requireActual('../updates'),
  BUILD_COMMIT: 'a'.repeat(40),
  checkUpdates: jest.fn(),
}));

/** Status and updates, with the Worker and GitHub stood in. Invented commits only. */

const STATUS: WorkerStatusResponse = {
  release: 'c'.repeat(40),
  now: '2026-12-07T09:00:00.000Z',
  nightly: { day: '2026-12-06', phase: 'done', running: false },
  rates: { newestDate: '2026-12-06', asOf: '2026-12-06T16:00:00.000Z' },
};
const check = checkUpdates as jest.Mock;

let backend: ReturnType<typeof fakeBackend>;
beforeEach(() => {
  jest.clearAllMocks();
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
});
afterEach(() => backend?.restore());

describe('status screen', () => {
  it('shows versions, a newer APK, unreleased Worker commits and the scheduled work', async () => {
    backend = fakeBackend({ 'GET /v1/status': () => json(200, STATUS) });
    check.mockResolvedValue({
      app: {
        kind: 'newer',
        sha: 'b'.repeat(40),
        date: '2026-12-06',
        url: 'https://github.com/demo/run/1',
      },
      worker: { kind: 'behind', commits: 2, url: 'https://github.com/demo/compare' },
    });
    await render(<StatusScreen />);
    await waitFor(() => expect(screen.getByTestId('status-app-newer')).toBeTruthy());
    expect(screen.getByTestId('status-worker-release')).toHaveTextContent(
      'Your backend runs ccccccc.',
    );
    expect(screen.getByTestId('status-app-build')).toHaveTextContent(/from aaaaaaa\./);
    expect(screen.getByTestId('status-app-newer')).toHaveTextContent(/passbook-bbbbbbb\.apk/);
    expect(screen.getByTestId('status-worker-behind')).toHaveTextContent(
      /main has 2 commits your backend does not run yet/,
    );
    expect(screen.getByTestId('status-nightly')).toHaveTextContent(
      'Finished for the night of Dec 6.',
    );
    expect(check).toHaveBeenCalledWith({
      appCommit: 'a'.repeat(40),
      workerCommit: 'c'.repeat(40),
      web: false,
    });
    await fireEvent.press(screen.getByTestId('status-open-build'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://github.com/demo/run/1');
    await fireEvent.press(screen.getByTestId('status-open-changes'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://github.com/demo/compare');
  });

  it('says when the last backup was made, opens it on GitHub, and says when one is late', async () => {
    check.mockResolvedValue({ app: { kind: 'current' }, worker: { kind: 'current' } });
    const said = async (backup: WorkerStatusResponse['backup']) => {
      backend?.restore();
      backend = fakeBackend({ 'GET /v1/status': () => json(200, { ...STATUS, backup }) });
      const { unmount } = await render(<StatusScreen />);
      const line = await screen.findByTestId('status-backup');
      const text = String(line.props.children);
      const open = screen.queryByTestId('status-open-backup');
      if (open) await fireEvent.press(open);
      await unmount();
      return text;
    };
    // A backend from before weekly backups leaves the field out.
    expect(await said(undefined)).toMatch(/^Your backend needs an update first\./);
    expect(await said(null)).toMatch(/^No backup is known yet\./);
    expect(Linking.openURL).not.toHaveBeenCalled();
    expect(await said({ at: '2026-12-06T09:26:00.000Z', run: '4711' })).toBe(
      'Your data was last backed up on Dec 6, 24 h ago. It is on GitHub, encrypted, for 90 days.',
    );
    expect(Linking.openURL).toHaveBeenCalledWith(
      'https://github.com/ReddyAI/manaclaude/actions/runs/4711',
    );
    expect(await said({ at: '2026-11-27T09:26:00.000Z', run: null })).toMatch(
      /^Your data was last backed up on Nov 27, .* see why the last run stopped\.$/,
    );
  });

  it('says all is current, and Check again asks once more', async () => {
    backend = fakeBackend({ 'GET /v1/status': () => json(200, STATUS) });
    check.mockResolvedValue({ app: { kind: 'current' }, worker: { kind: 'current' } });
    await render(<StatusScreen />);
    await waitFor(() => expect(screen.getByTestId('status-app-current')).toBeTruthy());
    expect(screen.getByTestId('status-worker-current')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('status-refresh'));
    await waitFor(() => expect(backend.sent('GET /v1/status')).toHaveLength(2));
    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  });

  it('opens the builds and the changes on GitHub when the repository is private', async () => {
    backend = fakeBackend({ 'GET /v1/status': () => json(200, STATUS) });
    check.mockResolvedValue({
      app: { kind: 'unknown', reason: 'The repository is private.', url: 'https://demo.test/runs' },
      worker: { kind: 'unknown', reason: 'Also private.', url: 'https://demo.test/compare' },
    });
    await render(<StatusScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('status-app-unknown')).toHaveTextContent(
        'The repository is private.',
      ),
    );
    await fireEvent.press(screen.getByText('Open the builds'));
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://demo.test/runs');
    await fireEvent.press(screen.getByText('See the changes'));
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://demo.test/compare');
  });

  it('says why it cannot tell, with no button when no page would help', async () => {
    backend = fakeBackend({ 'GET /v1/status': () => json(200, STATUS) });
    check.mockResolvedValue({
      app: { kind: 'unknown', reason: 'Could not reach GitHub.' },
      worker: { kind: 'current' },
    });
    await render(<StatusScreen />);
    await waitFor(() => expect(screen.getByTestId('status-app-unknown')).toBeTruthy());
    expect(screen.queryByTestId('status-app-unknown-open')).toBeNull();
  });

  it('says when the backend cannot be reached, and asks GitHub nothing', async () => {
    backend = fakeBackend({
      'GET /v1/status': () =>
        json(500, { error: 'internal', message: 'Something went wrong on the server.' }),
    });
    await render(<StatusScreen />);
    await waitFor(() => expect(screen.getByTestId('status-error')).toBeTruthy());
    expect(check).not.toHaveBeenCalled();
  });

  it('asks to set up the backend first', async () => {
    setBackendConfigForTests({ token: '' });
    await render(<StatusScreen />);
    expect(screen.getByText('Set up the backend first')).toBeTruthy();
  });
});
