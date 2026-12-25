import { act, fireEvent, screen } from '@testing-library/react-native';
import { getFinance } from '../../../../data/store';
import { makeAllData } from '../../../export/exportAll';
import { keepFile, saveFile, type MadeFile } from '../../../export/saveFile';
import { renderScreen } from '../../../planning/__tests__/helpers';
import { resetFinance } from '../../../transactions/__tests__/helpers';
import { ExportSection } from '../ExportSection';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../export/saveFile', () => ({
  SAVE_LABEL: 'Share',
  saveFile: jest.fn(),
  keepFile: jest.fn(),
}));
jest.mock('../../../export/exportAll', () => ({ makeAllData: jest.fn() }));

const zip: MadeFile = { name: 'passbook-2026-11-05.zip', type: 'application/zip', content: 'x' };
const press = (id: string) =>
  act(async () => {
    fireEvent.press(screen.getByTestId(id));
  });
const said = (id: string) => screen.queryByTestId(`${id}-said`)?.props.children as unknown;

beforeEach(() => {
  resetFinance();
  jest.mocked(saveFile).mockReset().mockResolvedValue(undefined);
  jest.mocked(keepFile!).mockReset().mockResolvedValue(true);
  jest.mocked(makeAllData).mockReset().mockResolvedValue({ file: zip, missing: [], stale: false });
});

describe('Export your data', () => {
  it('shares every transaction as a spreadsheet', async () => {
    await renderScreen(<ExportSection />);
    await press('export-transactions-send');
    const file = jest.mocked(saveFile).mock.calls[0]![0];
    expect(file).toMatchObject({ name: 'transactions-2026-11-05.csv', type: 'text/csv' });
    const lines = (file.content as string).trimEnd().split('\r\n').length;
    expect(lines).toBeGreaterThan(getFinance().transactions.filter((t) => !t.isSplitParent).length);
    // The share sheet has said it all.
    expect(said('export-transactions')).toBeUndefined();
  });

  it('saves everything to the phone and says so', async () => {
    await renderScreen(<ExportSection />);
    await press('export-everything-keep');
    expect(keepFile).toHaveBeenCalledWith(zip);
    expect(saveFile).not.toHaveBeenCalled();
    expect(said('export-everything')).toBe('Saved passbook-2026-11-05.zip.');
  });

  it('says nothing when no folder was picked', async () => {
    jest.mocked(keepFile!).mockResolvedValue(false);
    await renderScreen(<ExportSection />);
    await press('export-everything-keep');
    expect(said('export-everything')).toBeUndefined();
  });

  it('names what could not be fetched', async () => {
    jest
      .mocked(makeAllData)
      .mockResolvedValue({ file: zip, missing: ['online orders'], stale: true });
    await renderScreen(<ExportSection />);
    await press('export-everything-send');
    expect(said('export-everything')).toBe(
      "Without your online orders: the backend couldn't be reached.",
    );
  });

  it('says that data loaded earlier is what went in', async () => {
    jest.mocked(makeAllData).mockResolvedValue({ file: zip, missing: [], stale: true });
    await renderScreen(<ExportSection />);
    await press('export-everything-send');
    expect(said('export-everything')).toBe(
      "It has what the app loaded last: the backend couldn't be reached.",
    );
  });

  it('says so when the file could not be saved, and can try again', async () => {
    jest.mocked(saveFile).mockRejectedValueOnce(new Error('no room'));
    await renderScreen(<ExportSection />);
    await press('export-everything-send');
    expect(said('export-everything')).toBe('The file could not be saved. Try again.');
    await press('export-everything-send');
    expect(said('export-everything')).toBeUndefined();
  });
});
