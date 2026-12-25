import { act, render, screen, waitFor } from '@testing-library/react-native';
import { memo } from 'react';
import { Text } from 'react-native';
import { HoldWhileHidden } from '../HoldWhileHidden';
import { updateSettings, useSettings } from '../settingsStore';
import { getFinance, setFinance, updateFinance, useFinance } from '../store';

const start = getFinance();
const drawn = jest.fn();

/** A screen that counts how often it is drawn. */
const Accounts = memo(function Accounts() {
  drawn();
  const { accounts } = useFinance();
  const { hapticsEnabled } = useSettings();
  return (
    <Text testID="screen">{`${accounts.length} accounts, haptics ${hapticsEnabled ? 'on' : 'off'}`}</Text>
  );
});

const Tab = ({ shown }: { shown: boolean }) => (
  <HoldWhileHidden shown={shown}>
    <Accounts />
  </HoldWhileHidden>
);

const dropOne = () => act(() => updateFinance((d) => ({ ...d, accounts: d.accounts.slice(1) })));
const text = () => screen.getByTestId('screen').props.children as string;
const count = start.accounts.length;

beforeEach(() => {
  drawn.mockClear();
  setFinance(start);
  updateSettings({ hapticsEnabled: true });
});

describe('a screen out of sight', () => {
  it('follows every change at once while it is in front', async () => {
    await render(<Tab shown />);
    await dropOne();
    expect(text()).toBe(`${count - 1} accounts, haptics on`);
    await act(() => updateSettings({ hapticsEnabled: false }));
    expect(text()).toBe(`${count - 1} accounts, haptics off`);
  });

  it('is not redrawn by a change, and catches up once when things are calm', async () => {
    await render(<Tab shown={false} />);
    expect(drawn).toHaveBeenCalledTimes(1);
    await dropOne();
    await dropOne();
    await act(() => updateSettings({ hapticsEnabled: false }));
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(text()).toBe(`${count} accounts, haptics on`);
    await waitFor(() => expect(text()).toBe(`${count - 2} accounts, haptics off`), {
      timeout: 3000,
    });
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('is current in the same frame it is opened', async () => {
    const view = await render(<Tab shown={false} />);
    await dropOne();
    expect(text()).toBe(`${count} accounts, haptics on`);
    await view.rerender(<Tab shown />);
    expect(text()).toBe(`${count - 1} accounts, haptics on`);
    // Hiding it again shows what it showed last, never something older.
    await view.rerender(<Tab shown={false} />);
    expect(text()).toBe(`${count - 1} accounts, haptics on`);
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('is not redrawn by being opened when nothing changed', async () => {
    const view = await render(<Tab shown={false} />);
    await view.rerender(<Tab shown />);
    await view.rerender(<Tab shown={false} />);
    expect(drawn).toHaveBeenCalledTimes(1);
  });
});
