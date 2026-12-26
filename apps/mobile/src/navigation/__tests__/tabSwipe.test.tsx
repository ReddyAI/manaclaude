import { act, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Screen } from 'react-native-screens';
import { haptic } from '../../design/haptics';
import { ChipRow } from '../../design/components/ChipRow';
import { Text } from '../../design/components/Text';
import { useHoldTabs } from '../holdTabs';
import { landingMs, pulled, turns } from '../swipe';
import { TabBar } from '../TabBar';
import { TabSwipe, useNear, useTabPlace } from '../TabSwipe';
import { TABS } from '../tabs';

jest.mock('expo-router', () => ({
  router: { canDismiss: jest.fn(() => false), prefetch: jest.fn() },
  useSegments: () => [],
}));
jest.mock('../../design/haptics', () => ({
  ...jest.requireActual('../../design/haptics'),
  haptic: jest.fn(),
}));
// The finger is played by the test, through what the swipe asks to be told.
jest.mock('react-native-gesture-handler', () => ({
  usePanGesture: (config: object) => {
    (globalThis as { pan?: object }).pan = config;
    return config;
  },
  useNativeGesture: () => 'list',
  GestureDetector: ({ gesture, children }: { gesture: unknown; children: unknown }) => {
    if (gesture === 'list') (globalThis as { lists?: number }).lists = 1;
    return children;
  },
}));
// Shared values that last from one drawing to the next, and animations that are over in no time.
jest.mock('react-native-reanimated', () => {
  const { useState: keep } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  let ends: ReturnType<typeof setTimeout> | undefined;
  const make = (first: unknown) => {
    let value = first;
    return { get: () => value, set: (v: unknown) => void (value = v) };
  };
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (first: unknown) => keep(() => make(first))[0],
    useDerivedValue: (work: () => unknown) => keep(() => ({ get: work }))[0],
    useAnimatedStyle: (work: () => object) => work(),
    cancelAnimation: () => clearTimeout(ends),
    withTiming: (to: unknown, _: object, then?: (finished: boolean) => void) => {
      if (then) ends = setTimeout(() => then(true), 0);
      return to;
    },
    Easing: { out: () => null, cubic: null },
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (work: (...a: unknown[]) => void, ...a: unknown[]) => work(...a),
  scheduleOnUI: (work: (...a: unknown[]) => void, ...a: unknown[]) => work(...a),
}));

interface Pan {
  enabled: boolean;
  onActivate: (e: { translationX: number }) => void;
  onUpdate: (e: { translationX: number }) => void;
  onDeactivate: (e: { translationX: number; velocityX: number; canceled: boolean }) => void;
}
const pan = () => (globalThis as unknown as { pan: Pan }).pan;
/** The window is this wide in Jest. */
const WIDTH = 750;

let gone = 0;
/** On Android the way is counted from where it became a swipe, so it starts at 0. */
const down = (...moves: number[]) => {
  gone = 0;
  pan().onActivate({ translationX: 0 });
  for (gone of moves) pan().onUpdate({ translationX: gone });
};
const up = (velocityX = 0, canceled = false) =>
  pan().onDeactivate({ translationX: gone, velocityX, canceled });
const finger = (...moves: number[]) => act(async () => down(...moves));
const lift = (velocityX = 0, canceled = false) =>
  act(async () => {
    up(velocityX, canceled);
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

function Page({ name }: { name: string }) {
  useTabPlace(name);
  return <Text>{useNear(name) ? `${name} comes` : name}</Text>;
}

const shown = jest.fn();
const holder = { hold: (_: boolean) => {} };

/** The router's tabs in short: a screen for each, and the bar. */
function Tabs({ first = 'index', built = TABS.map((t) => t.name) }) {
  const [front, setFront] = useState(first);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    holder.hold = setHeld;
  }, []);
  useHoldTabs(held, 'transactions');
  const routes = TABS.map((t) => ({ key: `key-${t.name}`, name: t.name }));
  return (
    <TabSwipe>
      {built.map((name) => (
        <Screen key={name} activityState={front === name ? 2 : 0} testID={`scene-${name}`}>
          <Page name={name} />
        </Screen>
      ))}
      <TabBar
        state={{ index: routes.findIndex((r) => r.name === front), routes }}
        navigateToTab={(key) => {
          shown(key);
          setFront(key.replace('key-', ''));
        }}
        wide={false}
      />
    </TabSwipe>
  );
}
const state = (name: string) => screen.getByTestId(`scene-${name}`).props.activityState as number;

beforeEach(() => jest.clearAllMocks());

describe('the numbers of a swipe', () => {
  it('pulls the next page in, up to all of it, and never the other way', () => {
    expect(pulled(-90, 360, 1)).toBe(0.25);
    expect(pulled(90, 360, -1)).toBe(0.25);
    expect(pulled(40, 360, 1)).toBe(0);
    expect(pulled(-900, 360, 1)).toBe(1);
  });

  it('turns past the middle or with a flick, unless it is flicked back', () => {
    expect(turns(0.4, 0)).toBe(false);
    expect(turns(0.6, 0)).toBe(true);
    expect(turns(0.1, 2)).toBe(true);
    expect(turns(0.8, -2)).toBe(false);
  });

  it('lands as fast as the finger was, and never slowly', () => {
    expect(landingMs(0.5, 0)).toBe(280);
    expect(landingMs(0.5, 7.5)).toBe(200);
    expect(landingMs(0.5, 40)).toBe(140);
  });
});

describe('swiping between the tabs', () => {
  it('puts the next page on the window, turns to it and vibrates once', async () => {
    await render(<Tabs />);
    expect(pan().enabled).toBe(true);
    await finger(-20, -300);
    expect(screen.getByText('transactions comes')).toBeTruthy();
    expect([state('index'), state('transactions'), state('budgets')]).toEqual([2, 1, 0]);
    expect(haptic).not.toHaveBeenCalled();
    await lift(-1200);
    await waitFor(() => expect(shown.mock.calls).toEqual([['key-transactions']]));
    expect(haptic).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText('transactions')).toBeTruthy());
    expect([state('index'), state('transactions')]).toEqual([0, 2]);
    // And back again.
    await finger(20, WIDTH);
    expect(state('index')).toBe(1);
    await lift();
    // Landing takes a few frames, more of them on a busy computer.
    await waitFor(() => expect(shown).toHaveBeenLastCalledWith('key-index'));
  });

  it('slides back when it is let go too soon or the phone takes the finger away', async () => {
    await render(<Tabs />);
    for (const canceled of [false, true]) {
      await finger(-20, canceled ? -700 : -200);
      expect(state('transactions')).toBe(1);
      await lift(0, canceled);
      expect(state('transactions')).toBe(0);
    }
    expect(shown).not.toHaveBeenCalled();
    expect(haptic).not.toHaveBeenCalled();
  });

  it('stops at both ends', async () => {
    const { unmount } = await render(<Tabs />);
    await finger(30, 500);
    await lift(3000);
    await unmount();
    await render(<Tabs first="accounts" />);
    await finger(-30, -500);
    await lift(-3000);
    expect(shown).not.toHaveBeenCalled();
    expect(TABS.map((t) => state(t.name)).filter((s) => s === 1)).toEqual([]);
  });

  it('can be caught on its way back, or let go of for the other side', async () => {
    await render(<Tabs first="transactions" />);
    await act(async () => {
      down(-200);
      up();
      down(-5);
    });
    expect(state('budgets')).toBe(1);
    await act(async () => down(300));
    expect([state('index'), state('budgets')]).toEqual([1, 0]);
    await lift(1200);
    expect(shown.mock.calls).toEqual([['key-index']]);
    // Home is the first one: what was pulled in is put away again.
    await act(async () => {
      down(-200);
      up();
      down(300);
    });
    await lift();
    expect(TABS.map((t) => state(t.name)).filter((s) => s !== 0)).toEqual([2]);
  });

  it('counts a swipe so quick that the finger was up before it was told of a move', async () => {
    await render(<Tabs />);
    await finger();
    gone = -120;
    await lift(-2000);
    expect(shown.mock.calls).toEqual([['key-transactions']]);
    // One that never went anywhere is none.
    await finger();
    await lift();
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('leaves the finger to a sideways list on a tab, and leaves lists elsewhere as they are', async () => {
    const all = globalThis as { lists?: number };
    const row = (
      <ChipRow>
        <Text>All</Text>
      </ChipRow>
    );
    await render(row);
    expect(all.lists).toBeUndefined();
    await render(<TabSwipe>{row}</TabSwipe>);
    expect(all.lists).toBe(1);
  });

  it('is off on the pages that are not in the bar, and where something holds it', async () => {
    const { unmount } = await render(<Tabs first="settings" />);
    expect(pan().enabled).toBe(false);
    await unmount();
    await render(<Tabs first="transactions" />);
    expect(pan().enabled).toBe(true);
    await act(async () => holder.hold(true));
    expect(pan().enabled).toBe(false);
    await act(async () => holder.hold(false));
    expect(pan().enabled).toBe(true);
  });

  it('has a page built that was not there yet', async () => {
    await render(<Tabs built={['index']} />);
    await finger(-20, -500);
    expect(router.prefetch).toHaveBeenCalledWith('/transactions');
  });

  it('goes on to the page after the next when it is swiped twice in a row', async () => {
    await render(<Tabs />);
    await act(async () => {
      down(-5, -600);
      up(-900);
      // Before the first page has landed.
      down(-5, -600);
    });
    expect(shown).toHaveBeenLastCalledWith('key-transactions');
    await lift(-900);
    await waitFor(() => expect(shown).toHaveBeenLastCalledWith('key-budgets'));
    await waitFor(() => expect(state('budgets')).toBe(2));
    expect(TABS.map((t) => state(t.name)).filter((s) => s !== 0)).toEqual([2]);
  });
});
