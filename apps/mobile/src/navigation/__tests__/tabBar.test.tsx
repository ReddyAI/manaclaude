import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useTabReselect } from '../tabReselect';
import { TabBar } from '../TabBar';
import { barTabFor, TABS } from '../tabs';

jest.mock('expo-router', () => ({
  router: { canDismiss: jest.fn(() => false), navigate: jest.fn(), dismissAll: jest.fn() },
  useSegments: () => [],
}));
jest.mock('../../design/haptics', () => ({
  ...jest.requireActual('../../design/haptics'),
  haptic: jest.fn(),
}));

const routes = TABS.map((t) => ({ key: `key-${t.name}`, name: t.name }));
const at = (name: string) => ({ index: routes.findIndex((r) => r.name === name), routes });

describe('the phone bar', () => {
  it('has the five daily screens and no More menu', async () => {
    await render(<TabBar state={at('index')} navigateToTab={() => {}} wide={false} />);
    const labels = screen.getAllByRole('tab').map((t) => t.props.accessibilityLabel);
    expect(labels).toEqual(['Home', 'Transactions', 'Budgets', 'Recurring', 'Accounts']);
    expect(screen.queryByText('More')).toBeNull();
  });

  it('keeps a tab marked on the screens that open from it', () => {
    expect(barTabFor('networth')).toBe('accounts');
    expect(barTabFor('settings')).toBe('index');
    expect(barTabFor('budgets')).toBe('budgets');
  });

  it('opens another tab, and scrolls the current one to the top', async () => {
    const navigateToTab = jest.fn();
    const toTop = jest.fn();
    function Listener() {
      useTabReselect('budgets', toTop);
      return null;
    }
    await render(
      <>
        <TabBar state={at('budgets')} navigateToTab={navigateToTab} wide={false} />
        <Listener />
      </>,
    );
    await fireEvent.press(screen.getByTestId('tab-recurring'));
    expect(navigateToTab).toHaveBeenCalledWith('key-recurring');
    expect(toTop).not.toHaveBeenCalled();
    navigateToTab.mockClear();
    await act(async () => {
      fireEvent.press(screen.getByTestId('tab-budgets'));
    });
    expect(navigateToTab).not.toHaveBeenCalled();
    expect(toTop).toHaveBeenCalledTimes(1);
  });
});
