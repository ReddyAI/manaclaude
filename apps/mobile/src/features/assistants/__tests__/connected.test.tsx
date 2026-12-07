import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { McpClientSummary } from '@manaclaude/shared';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, json } from '../../../data/backend/__tests__/helpers';
import { assistantStatus, ConnectedAssistants } from '../ConnectedAssistants';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

/** Assistants registered with the Worker's MCP server. Invented data only. */

const claude: McpClientSummary = {
  clientId: 'cl_claude',
  name: 'Invented Claude',
  redirectHosts: ['assistant.example'],
  registeredAt: '2026-11-20T10:00:00.000Z',
  connected: true,
  connectedAt: '2026-11-20T10:01:00.000Z',
  scopes: ['read'],
};
const stale: McpClientSummary = {
  clientId: 'cl_old',
  name: null,
  redirectHosts: [],
  registeredAt: null,
  connected: false,
  connectedAt: null,
  scopes: [],
};

let backend: ReturnType<typeof fakeBackend>;
beforeEach(() => setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' }));
afterEach(() => backend?.restore());

describe('connected assistants', () => {
  it('says whether each is allowed in', () => {
    expect(assistantStatus(claude)).toBe('Allowed Nov 20 · read');
    expect(assistantStatus(stale)).toBe('Registered, not allowed in');
  });

  it('lists them and removes one after a second tap, then lists again', async () => {
    let gone = false;
    backend = fakeBackend({
      'GET /v1/mcp/clients': () => json(200, { clients: gone ? [stale] : [claude, stale] }),
      'DELETE /v1/mcp/clients/cl_claude': () => {
        gone = true;
        return json(200, { deleted: true });
      },
    });
    await render(<ConnectedAssistants />);
    await waitFor(() => expect(screen.getByTestId('assistant-cl_claude')).toBeTruthy());
    expect(screen.getByText('An assistant with no name')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-remove-cl_claude'));
    expect(backend.sent('DELETE /v1/mcp/clients/cl_claude')).toHaveLength(0);
    expect(screen.getByText(/works for up to an hour more/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-remove-cl_claude'));
    await waitFor(() => expect(screen.queryByTestId('assistant-cl_claude')).toBeNull());
    expect(backend.sent('DELETE /v1/mcp/clients/cl_claude')).toHaveLength(1);
    expect(backend.sent('GET /v1/mcp/clients')).toHaveLength(2);
  });

  it('says why a removal failed', async () => {
    backend = fakeBackend({
      'GET /v1/mcp/clients': () => json(200, { clients: [claude] }),
      'DELETE /v1/mcp/clients/cl_claude': () =>
        json(503, { error: 'maintenance', message: 'Maintenance is on.' }),
    });
    await render(<ConnectedAssistants />);
    await waitFor(() => expect(screen.getByTestId('assistant-cl_claude')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('assistant-remove-cl_claude'));
    await fireEvent.press(screen.getByTestId('assistant-remove-cl_claude'));
    await waitFor(() =>
      expect(screen.getByTestId('assistants-problem')).toHaveTextContent(
        'Not removed. Maintenance is on.',
      ),
    );
  });
});
