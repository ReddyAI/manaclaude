import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createSampleData } from '@manaclaude/shared/sample';
import { Linking } from 'react-native';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { PassesScreen } from '../PassesScreen';
import { onTrip, tripOver } from '../../lock/trip';
import { resetPassesForTests } from '../passesStore';
import { fromScan, SCAN_TYPES, scanTypeOf } from '../scanCode';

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

const mockPicture = {
  pick: jest.fn(),
  scan: jest.fn(),
  deleted: [] as string[],
};

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: (...args: unknown[]) => mockPicture.pick(...args),
}));
jest.mock('expo-file-system', () => ({
  File: function (path: string) {
    return { delete: () => mockPicture.deleted.push(path) };
  },
}));
jest.mock('expo-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    scanFromURLAsync: (...args: unknown[]) => mockPicture.scan(...args),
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

const PICTURE = 'file:///cache/ImagePicker/invented.png';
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
  mockPicture.pick.mockResolvedValue({ canceled: false, assets: [{ uri: PICTURE }] });
  mockPicture.scan.mockResolvedValue([]);
  mockPicture.deleted = [];
  tripOver();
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

  it('takes the kind of barcode along with the number', async () => {
    await openSheet();
    await press('pass-scan');
    await waitFor(() => expect(screen.getByTestId('pass-camera')).toBeTruthy());
    await act(async () => {
      mockCamera.onScan!({ type: 'ean13', data: '4006381333931' });
      await settle();
    });
    expect(value('pass-code')).toBe('4006381333931');
    expect(screen.getByTestId('pass-scan-note').props.children).toBe('Scanned an EAN-13 barcode.');
    expect(screen.getByTestId('pass-shape-ean13').props.accessibilityState).toEqual({
      selected: true,
    });
    // Typing over the code drops the note.
    await fireEvent.changeText(screen.getByTestId('pass-code'), '4006381333932');
    expect(screen.queryByTestId('pass-scan-note')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('pass-name'), 'Invented market card');
    await press('pass-save');
    expect(
      screen.getByText("The last digit doesn't fit the others. Check the number."),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('pass-code'), '4006381333931');
    await press('pass-save');
    expect(backend.sent('PUT /v1/passes/pass_test_new')[0]!.body).toMatchObject({
      code: '4006381333931',
      codeFormat: 'code128',
      codeKind: 'ean13',
    });
  });

  it('offers the other kinds when they are asked for', async () => {
    await openSheet();
    expect(screen.queryByTestId('pass-shape-pdf417')).toBeNull();
    await press('pass-shapes-all');
    await press('pass-shape-pdf417');
    await fireEvent.changeText(screen.getByTestId('pass-name'), 'Invented ferry ticket');
    await fireEvent.changeText(screen.getByTestId('pass-code'), 'DECK 4 SEAT 11');
    await press('pass-save');
    expect(backend.sent('PUT /v1/passes/pass_test_new')[0]!.body).toMatchObject({
      codeFormat: 'qr',
      codeKind: 'pdf417',
    });
  });

  it('says plainly when the camera is refused, and offers Settings', async () => {
    mockCamera.permission = { granted: false, canAskAgain: false, status: 'denied' };
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await openSheet();
    await press('pass-scan');
    expect(mockCamera.request).not.toHaveBeenCalled();
    expect(screen.getByTestId('pass-scan-denied').props.children).toBe(
      'Passbook is not allowed to use the camera. Allow it in Settings, then try again, or type the number instead.',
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

describe('reading a code off a screenshot', () => {
  const shows = (codes: { type: string; data: string }[]) =>
    mockPicture.scan.mockResolvedValue(codes);

  it('fills the code and its kind, and deletes the copy of the picture', async () => {
    shows([{ type: 'ean13', data: '4006381333931' }]);
    await openSheet();
    await press('pass-picture');
    // Asked for by name: left out, the camera library looks for QR codes only.
    expect(mockPicture.scan).toHaveBeenCalledWith(PICTURE, [...SCAN_TYPES]);
    expect(value('pass-code')).toBe('4006381333931');
    expect(screen.getByTestId('pass-scan-note').props.children).toBe('Scanned an EAN-13 barcode.');
    expect(mockPicture.deleted).toEqual([PICTURE]);
    // Coming back from the pictures doesn't lock the app.
    expect(onTrip()).toBe(true);

    await fireEvent.changeText(screen.getByTestId('pass-name'), 'Invented market card');
    await press('pass-save');
    expect(backend.sent('PUT /v1/passes/pass_test_new')[0]!.body).toMatchObject({
      code: '4006381333931',
      codeKind: 'ean13',
    });
  });

  it('lets you pick when the picture has several, each shown once', async () => {
    shows([
      { type: 'code128', data: 'GC-1001' },
      { type: 'qr', data: 'https://shop.example.test/app' },
      { type: 'code128', data: 'GC-1001' },
    ]);
    await openSheet();
    await press('pass-picture');
    expect(value('pass-code')).toBe('');
    expect(screen.getByTestId('pass-found-1')).toBeTruthy();
    expect(screen.queryByTestId('pass-found-2')).toBeNull();
    await press('pass-found-0');
    expect(value('pass-code')).toBe('GC-1001');
    expect(screen.queryByTestId('pass-found')).toBeNull();
  });

  it('says what to do when there is none, and keeps what was typed', async () => {
    await openSheet();
    await fireEvent.changeText(screen.getByTestId('pass-code'), 'GC-7');
    await press('pass-picture');
    expect(screen.getByTestId('pass-picture-problem').props.children).toBe(
      'No code found. Crop the picture so the code fills most of it, or type the number.',
    );
    expect(value('pass-code')).toBe('GC-7');
    expect(mockPicture.deleted).toEqual([PICTURE]);
    await fireEvent.changeText(screen.getByTestId('pass-code'), 'GC-77');
    expect(screen.queryByTestId('pass-picture-problem')).toBeNull();
  });

  it('changes nothing when no picture is picked', async () => {
    mockPicture.pick.mockResolvedValue({ canceled: true, assets: null });
    await openSheet();
    await press('pass-picture');
    expect(mockPicture.scan).not.toHaveBeenCalled();
    expect(screen.queryByTestId('pass-picture-problem')).toBeNull();
    expect(value('pass-code')).toBe('');
  });

  it("keeps a kind the app can't draw as text", async () => {
    shows([{ type: 'maxicode', data: 'PARCEL 12' }]);
    await openSheet();
    await press('pass-picture');
    expect(value('pass-code')).toBe('PARCEL 12');
    expect(screen.getByTestId('pass-shape-none').props.accessibilityState).toEqual({
      selected: true,
    });
  });

  it('says so when the picture cannot be read', async () => {
    mockPicture.scan.mockRejectedValue(new Error('no reader'));
    await openSheet();
    await press('pass-picture');
    expect(screen.getByTestId('pass-picture-problem').props.children).toBe(
      "The picture couldn't be read. Try another one, or type the number.",
    );
    expect(mockPicture.deleted).toEqual([PICTURE]);
  });
});

describe('fromScan', () => {
  it('keeps QR and Code 128 as they are', () => {
    expect(fromScan('qr', ' ABC ')).toEqual({
      code: 'ABC',
      shape: 'qr',
      note: 'Scanned a QR code.',
    });
    expect(fromScan('code128', 'GC-77')).toMatchObject({ code: 'GC-77', shape: 'code128' });
  });

  it('keeps every other kind as it is too', () => {
    expect(fromScan('pdf417', 'TICKET-42')).toMatchObject({ shape: 'pdf417' });
    expect(fromScan('org.iso.Aztec', 'BOARD-9')).toEqual({
      code: 'BOARD-9',
      shape: 'aztec',
      note: 'Scanned an Aztec code.',
    });
    expect(fromScan('upc_a', '036000291452')).toMatchObject({
      shape: 'upca',
      note: 'Scanned a UPC-A barcode.',
    });
    expect(fromScan('itf14', '00012345678905')).toMatchObject({ shape: 'itf' });
  });

  it('falls back to the closest kind when a code reads as something its kind cannot hold', () => {
    const odd = fromScan('ean8', '1234567890');
    expect(odd).toMatchObject({ code: '1234567890', shape: 'code128' });
    expect(odd?.note).toMatch(/^Scanned an EAN-8 barcode\. The app can't draw it as it was read/);
  });

  it('keeps what it cannot draw as text only', () => {
    expect(fromScan('code128', 'café')).toMatchObject({ shape: 'none' });
    expect(fromScan('unknown', '1234')).toEqual({
      code: '1234',
      shape: 'none',
      note: "Scanned a code. The app can't draw this one, so it's kept as text only.",
    });
    expect(fromScan('qr', '   ')).toBeNull();
    // The backend takes no line breaks, so the pass could not be saved with them.
    expect(fromScan('qr', 'Invented club\r\nNo 42')).toMatchObject({
      code: 'Invented club No 42',
      shape: 'none',
    });
  });

  it('reads the spellings each platform uses for a kind', () => {
    expect(scanTypeOf('org.iso.QRCode')).toBe('qr');
    expect(scanTypeOf('org.gs1.EAN-13')).toBe('ean13');
    expect(scanTypeOf('upc_a')).toBe('upc_a');
    expect(scanTypeOf('ITF')).toBe('itf14');
    expect(scanTypeOf('maxicode')).toBeNull();
  });
});
