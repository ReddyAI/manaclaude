import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Pass } from '@manaclaude/shared';
import { settle } from '../../../data/backend/__tests__/helpers';
import { Screen } from '../../../design/components/Screen';
import { Text } from '../../../design/components/Text';
import { Root } from '../../assistant/__tests__/helpers';
import { readPage } from '../../assistant/page';
import { sealPin } from '../pin/cipher';
import { PassPin } from '../pin/PassPin';
import { PinField } from '../pin/PinField';

jest.mock('react-native/Libraries/Components/View/View', () => ({
  __esModule: true,
  default: 'View',
}));
jest.mock('react-native/Libraries/Text/Text', () => ({ __esModule: true, default: 'Text' }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useIsFocused: () => true,
}));
jest.mock('expo-crypto', () => require('../../../../test/cryptoMock').cryptoMock);
const mockKey = { id: '0a1b2c3d', key: Buffer.alloc(32, 7).toString('base64') };
jest.mock('../pin/pinKeys', () => ({
  keyFor: async () => mockKey,
  currentKey: async () => mockKey,
  keepKey: jest.fn(),
}));
jest.mock('../../lock/phone', () => ({
  ...jest.requireActual('../../lock/phone'),
  lockPhone: () => ({ hideFromPictures: async () => {}, clearClipboard: async () => {} }),
}));
jest.mock('../../lock/lock', () => ({
  ...jest.requireActual('../../lock/lock'),
  getLock: () => ({ on: true }),
  useLock: () => ({ on: true }),
  confirmOwner: async () => true,
}));
jest.mock('../passesStore', () => ({ usePasses: () => ({ passes: [], keepsPins: true }) }));

/** What the assistant reads of a page is what it can send to an AI. Invented PINs only. */
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};

it('passes by a PIN that shows on the page of its card', async () => {
  const pass = { id: 'pass_gc', sealedPin: await sealPin('7306', 'pass_gc', mockKey) } as Pass & {
    sealedPin: string;
  };
  await render(
    <Root>
      <Screen title="Invented bookshop card">
        <Text>$50.00 left</Text>
        <PassPin pass={pass} />
      </Screen>
    </Root>,
  );
  await press('pass-pin-show');
  await waitFor(() => expect(screen.getByText('7306')).toBeTruthy());
  const page = readPage();
  expect(page.text).toContain('$50.00 left');
  expect(page.text).not.toContain('7306');
  // It can't press Show or Copy either.
  expect(page.controls.map((c) => c.label).join()).not.toMatch(/Show|Hide|Copy/);
});

it('passes by a PIN that is being typed, with the eye open too', async () => {
  await render(
    <Root>
      <Screen title="Add a gift card">
        <Text>What it is</Text>
        <PinField
          value="5512"
          onChangeText={() => {}}
          saved
          gone={false}
          onGone={() => {}}
          disabled={false}
        />
      </Screen>
    </Root>,
  );
  await press('pass-pin-eye');
  const { text } = readPage();
  expect(text).toContain('What it is');
  expect(text).not.toContain('5512');
});
