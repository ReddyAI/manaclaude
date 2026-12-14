import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createSampleData } from '@manaclaude/shared/sample';
import { Linking } from 'react-native';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { PassesScreen } from '../PassesScreen';
import { resetPassesForTests } from '../passesStore';
import { fromScan, scanTypeOf } from '../scanCode';

/** Scanning a pass's code with the camera. The camera is a stand-in; all data is invented. */

interface MockPermission {
  granted: boolean;
  canAskAgain: boolean;
  status: string;
}
const mockCamera: {
  permission: MockPermission | null;
  answer: MockPermission;
  request: jest.Mock;
  onScan: ((r: { type: string; data: string }) => void) | null;
  setPermission: ((p: MockPermission) => void) | null;
} = {
  permission: null,
  answer: { granted: true, canAskAgain: true, status: 'granted' },
  request: jest.fn(),
  onScan: null,
  setPermission: null,
};

jest.mock('expo-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    PermissionStatus: { GRANTED: 'granted', UNDETERMINED: 'undetermined', DENIED: 'denied' },
    useCameraPermissions: () => {
      const [permission, setPermission] = React.useState(mockCamera.permission);
      mockCamera.setPermission = setPermission;
      const request = React.useCallback(async () => {
        mockCamera.request();
        setPermission(mockCamera.answer);
        return mockCamera.answer;
      }, []);
      return [permission, request];
    },
    CameraView: (props: {
      testID?: string;
      onBarcodeScanned?: (r: { type: string; data: string }) => void;
    }) => {
      mockCamera.onScan = props.onBarcodeScanned ?? null;
      return React.createElement(View, { testID: props.testID });
    },
  };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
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

const NOW = new Date('2026-12-14T12:00:00');
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const value = (id: string) => screen.getByTestId(id).props.value as string;

let backend: ReturnType<typeof fakeBackend>;

beforeEach(() => {
  jest.clearAllMocks();
  resetPassesForTests();
  mockCamera.permission = { granted: false, canAskAgain: true, status: 'undetermined' };
  mockCamera.answer = { granted: true, canAskAgain: true, status: 'granted' };
  mockCamera.onScan = null;
  setFinance(createSampleData());
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  backend = fakeBackend({
    'GET /v1/passes': () => json(200, { passes: [] }),
    'PUT /v1/passes/pass_test_new': (call) =>
      json(201, {
        pass: {
          ...(call.body as object),
          id: 'pass_test_new',
          createdAt: '2026-12-14T00:00:00.000Z',
          updatedAt: '2026-12-14T00:00:00.000Z',
        },
        created: true,
      }),
  });
});
afterEach(() => backend.restore());

async function openSheet() {
  await renderScreen(<PassesScreen now={NOW} />);
  await waitFor(() => expect(screen.getByTestId('passes-empty')).toBeTruthy());
  await press('passes-add');
}

describe('scanning a code into a new pass', () => {
  it('asks for the camera, then fills the code and its format from a scan', async () => {
    await openSheet();
    await press('pass-scan');
    expect(mockCamera.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('pass-camera')).toBeTruthy());
    await act(async () => {
      mockCamera.onScan!({ type: 'qr', data: 'https://club.example.test/m/7731' });
      await settle();
    });
    expect(screen.queryByTestId('pass-scanner')).toBeNull();
    expect(value('pass-code')).toBe('https://club.example.test/m/7731');
    expect(screen.getByTestId('pass-scan-note').props.children).toBe('Scanned a QR code.');

    await fireEvent.changeText(screen.getByTestId('pass-name'), 'Invented club');
    await press('pass-save');
    expect(backend.sent('PUT /v1/passes/pass_test_new')[0]!.body).toMatchObject({
      code: 'https://club.example.test/m/7731',
      codeFormat: 'qr',
    });
  });

  it('keeps only the first code the camera reads', async () => {
    await openSheet();
    await press('pass-scan');
    await waitFor(() => expect(screen.getByTestId('pass-camera')).toBeTruthy());
    const onScan = mockCamera.onScan!;
    await act(async () => {
      onScan({ type: 'code128', data: 'GC-1001' });
      onScan({ type: 'code128', data: 'GC-2002' });
      await settle();
    });
    expect(value('pass-code')).toBe('GC-1001');
  });

  it('shows another kind of barcode as a standard one and says so', async () => {
    await openSheet();
    await press('pass-scan');
    await waitFor(() => expect(screen.getByTestId('pass-camera')).toBeTruthy());
    await act(async () => {
      mockCamera.onScan!({ type: 'ean13', data: '4006381333931' });
      await settle();
    });
    expect(value('pass-code')).toBe('4006381333931');
    expect(screen.getByTestId('pass-scan-note').props.children).toBe(
      'Scanned an EAN-13 barcode. It will show as a standard barcode with the same number, which most shop scanners read.',
    );
    // Typing over the code drops the note.
    await fireEvent.changeText(screen.getByTestId('pass-code'), '4006381333932');
    expect(screen.queryByTestId('pass-scan-note')).toBeNull();
  });

  it('says plainly when the camera is refused, and offers Settings', async () => {
    mockCamera.permission = { granted: false, canAskAgain: false, status: 'denied' };
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await openSheet();
    await press('pass-scan');
    expect(mockCamera.request).not.toHaveBeenCalled();
    expect(screen.getByTestId('pass-scan-denied').props.children).toBe(
      'Billionaire is not allowed to use the camera. Allow it in Settings, then try again, or type the number instead.',
    );
    expect(screen.queryByTestId('pass-camera')).toBeNull();
    await press('pass-scan-settings');
    expect(openSettings).toHaveBeenCalledTimes(1);
    await press('pass-scan-cancel');
    expect(screen.queryByTestId('pass-scanner')).toBeNull();
    expect(screen.getByTestId('pass-scan')).toBeTruthy();
  });

  it('offers to ask again when the first answer was no', async () => {
    mockCamera.answer = { granted: false, canAskAgain: true, status: 'denied' };
    await openSheet();
    await press('pass-scan');
    await waitFor(() => expect(screen.getByTestId('pass-scan-denied')).toBeTruthy());
    mockCamera.answer = { granted: true, canAskAgain: true, status: 'granted' };
    await press('pass-scan-allow');
    await waitFor(() => expect(screen.getByTestId('pass-camera')).toBeTruthy());
  });
});

describe('fromScan', () => {
  it('keeps QR and Code 128 as they are', () => {
    expect(fromScan('qr', ' ABC ')).toEqual({
      code: 'ABC',
      codeFormat: 'qr',
      note: 'Scanned a QR code.',
    });
    expect(fromScan('code128', 'GC-77')).toMatchObject({ code: 'GC-77', codeFormat: 'code128' });
  });

  it('draws other square codes as a QR code', () => {
    expect(fromScan('pdf417', 'TICKET-42')).toMatchObject({ codeFormat: 'qr' });
    expect(fromScan('org.iso.Aztec', 'BOARD-9')?.note).toMatch(/^Scanned an Aztec code\./);
  });

  it('keeps what it cannot draw as text only', () => {
    expect(fromScan('code128', 'café')).toMatchObject({ codeFormat: 'none' });
    expect(fromScan('unknown', '1234')).toEqual({
      code: '1234',
      codeFormat: 'none',
      note: 'Scanned a code. The app cannot draw this one, so it is kept as text only.',
    });
    expect(fromScan('qr', '   ')).toBeNull();
  });

  it('reads the spellings each platform uses for a kind', () => {
    expect(scanTypeOf('org.iso.QRCode')).toBe('qr');
    expect(scanTypeOf('org.gs1.EAN-13')).toBe('ean13');
    expect(scanTypeOf('upc_a')).toBe('upc_a');
    expect(scanTypeOf('ITF')).toBe('itf14');
    expect(scanTypeOf('maxicode')).toBeNull();
  });
});
