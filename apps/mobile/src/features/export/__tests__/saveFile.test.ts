import type * as SaveFile from '../saveFile';

const mockWrite = jest.fn();
const mockOpened: string[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  Directory: class {},
  File: class {
    constructor(uri: string) {
      mockOpened.push(uri);
    }
    write = mockWrite;
  },
}));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));
const mockStart = jest.fn();
jest.mock('expo-intent-launcher', () => ({
  ResultCode: { Success: -1, Canceled: 0 },
  startActivityAsync: (...args: unknown[]) => mockStart(...args) as unknown,
}));

/** The module as it loads on this system. */
function on(os: 'android' | 'ios'): typeof SaveFile {
  let loaded: typeof SaveFile | undefined;
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ Platform: { OS: os } }));
    loaded = jest.requireActual<typeof SaveFile>('../saveFile');
  });
  return loaded!;
}

const file = { name: 'passbook-2026-11-05.zip', type: 'application/zip', content: 'x' };

beforeEach(() => {
  mockWrite.mockReset();
  mockStart.mockReset();
  mockOpened.length = 0;
});

describe('saving a file to the phone', () => {
  it('asks where with the name filled in, and writes the file there', async () => {
    mockStart.mockResolvedValue({ resultCode: -1, data: 'content://downloads/7' });
    await expect(on('android').keepFile!(file)).resolves.toBe(true);
    expect(mockStart).toHaveBeenCalledWith('android.intent.action.CREATE_DOCUMENT', {
      category: 'android.intent.category.OPENABLE',
      type: 'application/zip',
      extra: { 'android.intent.extra.TITLE': 'passbook-2026-11-05.zip' },
    });
    expect(mockOpened).toEqual(['content://downloads/7']);
    expect(mockWrite).toHaveBeenCalledWith('x');
  });

  it('writes nothing when it was closed', async () => {
    mockStart.mockResolvedValue({ resultCode: 0 });
    await expect(on('android').keepFile!(file)).resolves.toBe(false);
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("is only there on Android: an iPhone's share sheet can save too", () => {
    expect(on('ios').keepFile).toBeNull();
  });
});
