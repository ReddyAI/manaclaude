import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Keyboard, Platform, Text } from 'react-native';
import { Screen } from '../../../design/components/Screen';
import { PageTools, type PageToolSet } from '../../../design/pageTrail';
import { ScreenShown } from '../../../design/reach';
import { comeFrom, OnTab } from '../../../navigation/cameFrom';
import { goBack, goTo, goToScreen } from '../../../navigation/navigate';
import { AssistantButton, FloatingAssistantButton } from '../../assistant/AssistantSheet';
import { setAssistant, type AssistantPhase } from '../../assistant/state';
import { CashQuickAddButton } from '../../transactions/CashQuickAdd';
import { SettingsButton } from '../SettingsButton';
import { SettingsScreen } from '../SettingsScreen';

/** The gear at the top right and the AI at the bottom right of every page on a phone. */

let mockWidth = 412;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  // eslint-disable-next-line no-restricted-syntax -- a window, not a style
  default: () => ({ width: mockWidth, height: 900, scale: 1, fontScale: 1 }),
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
}));

const TOOLS: PageToolSet = {
  header: <AssistantButton />,
  gear: <SettingsButton />,
  corner: <FloatingAssistantButton />,
};
type Props = Partial<Parameters<typeof Screen>[0]>;
const page = (tab: string | null, props: Props = {}) =>
  render(
    <PageTools value={TOOLS}>
      <OnTab value={tab}>
        <Screen title="Page" tab={tab ?? undefined} {...props}>
          <Text>Something</Text>
        </Screen>
      </OnTab>
    </PageTools>,
  );
const ids = () => ['open-settings', 'ask-entry'].map((id) => screen.queryAllByTestId(id).length);

beforeEach(() => {
  jest.clearAllMocks();
  mockWidth = 412;
  comeFrom('index');
});
afterEach(() => act(() => setAssistant(null)));

describe('the gear', () => {
  it('opens the Settings that is there already from a tab', async () => {
    await page('accounts');
    await fireEvent.press(screen.getByTestId('open-settings'));
    expect(goToScreen).toHaveBeenCalledWith('/settings');
  });

  it('opens it over a page that was opened from a tab, so that Back returns to it', async () => {
    await page(null, { back: '/accounts' });
    await fireEvent.press(screen.getByTestId('open-settings'));
    expect(goTo).toHaveBeenCalledWith('/settings/all');
    expect(goToScreen).not.toHaveBeenCalled();
  });

  it('is on neither Settings nor its pages', async () => {
    const { unmount } = await page('settings');
    expect(ids()).toEqual([0, 1]);
    await unmount();
    await page(null, { back: '/settings' });
    expect(ids()).toEqual([0, 1]);
  });

  it('leaves the header to the AI where the sidebar has Settings', async () => {
    mockWidth = 1280;
    await page('accounts', { overlay: <CashQuickAddButton /> });
    expect(ids()).toEqual([0, 1]);
    expect(screen.queryByTestId('cash-quick-add')).toBeNull();
  });
});

describe('Back in Settings', () => {
  const settings = (tab: string | null) =>
    render(
      <OnTab value={tab}>
        <ScreenShown value>
          <SettingsScreen />
        </ScreenShown>
      </OnTab>,
    );

  it('goes to the tab you came from', async () => {
    comeFrom('accounts');
    await settings('settings');
    await fireEvent.press(screen.getByTestId('back-action'));
    expect(goToScreen).toHaveBeenLastCalledWith('/accounts');
    comeFrom('index');
    await fireEvent.press(screen.getByTestId('back-action'));
    expect(goToScreen).toHaveBeenLastCalledWith('/');
  });

  it("does so with the phone's own Back", async () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    let pressBack: Parameters<typeof BackHandler.addEventListener>[1] | undefined;
    const listen = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, handler) => {
      pressBack = handler;
      return { remove: jest.fn() };
    });
    try {
      comeFrom('budgets');
      await settings('settings');
      expect(pressBack!({} as Parameters<NonNullable<typeof pressBack>>[0])).toBe(true);
      expect(goToScreen).toHaveBeenLastCalledWith('/budgets');
    } finally {
      listen.mockRestore();
      Platform.OS = os;
    }
  });

  it('is the usual one for the list opened over a page', async () => {
    await settings(null);
    await fireEvent.press(screen.getByTestId('back-action'));
    expect(goBack).toHaveBeenCalledWith('/');
  });
});

describe('the AI button on a phone', () => {
  const during = (phase: AssistantPhase) =>
    act(() =>
      setAssistant({
        phase,
        goal: 'add $4 tea',
        line: '',
        choices: [],
        low: false,
        pointer: null,
        leaving: false,
      }),
    );

  it('makes room while the assistant works, and for the keyboard', async () => {
    const heard = new Map<string, () => void>();
    const listen = jest.spyOn(Keyboard, 'addListener').mockImplementation(((
      event: string,
      handler: () => void,
    ) => {
      heard.set(event, handler);
      return { remove: jest.fn() };
    }) as unknown as typeof Keyboard.addListener);
    await page('index');
    expect(ids()).toEqual([1, 1]);
    await during('acting');
    expect(ids()).toEqual([1, 0]);
    await during('done');
    expect(ids()).toEqual([1, 1]);
    await act(() => heard.get('keyboardDidShow')!());
    expect(ids()).toEqual([1, 0]);
    await act(() => heard.get('keyboardDidHide')!());
    expect(ids()).toEqual([1, 1]);
    listen.mockRestore();
  });

  it('is gone on a page that needs the room', async () => {
    await page('transactions', { quiet: true });
    expect(ids()).toEqual([1, 0]);
  });
});
