import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Text } from 'react-native';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { SheetActions, SheetConfirm } from '../SheetActions';

let mockWidth = 412;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 900, scale: 1, fontScale: 1 }),
}));
jest.mock('../../haptics', () => ({ ...jest.requireActual('../../haptics'), haptic: jest.fn() }));

function Sheet({ item, onClose = () => {} }: { item: string | null; onClose?: () => void }) {
  return (
    <BottomSheet
      visible={item !== null}
      onClose={onClose}
      title={item ?? ''}
      footer={
        item ? (
          <SheetActions>
            <Button label="Save" onPress={() => {}} testID="save" />
          </SheetActions>
        ) : null
      }
      testID="sheet"
    >
      {item ? <Text testID="content">{`About ${item}`}</Text> : null}
    </BottomSheet>
  );
}

/** Whether an element is inside the part of the sheet that scrolls. */
function scrolls(testID: string): boolean {
  let at = screen.getByTestId(testID).parent;
  while (at && at.type !== 'RCTScrollView') at = at.parent;
  return at !== null;
}

/** Longer than a sheet takes to slide away. */
const slideAway = () => act(() => new Promise<void>((done) => setTimeout(done, 600)));

describe('BottomSheet', () => {
  afterEach(() => {
    mockWidth = 412;
  });

  it('keeps its buttons out of the part that scrolls, inside the sheet', async () => {
    await render(<Sheet item="Coffee" />);
    const sheet = within(screen.getByTestId('sheet'));
    expect(sheet.getByTestId('save')).toBeTruthy();
    expect(sheet.getByTestId('content')).toBeTruthy();
    expect(scrolls('content')).toBe(true);
    expect(scrolls('save')).toBe(false);
  });

  it('holds what it showed until it has slid away, then is gone', async () => {
    const view = await render(<Sheet item="Coffee" />);
    await view.rerender(<Sheet item={null} />);
    expect(screen.getByTestId('content')).toHaveTextContent('About Coffee');
    expect(screen.getByTestId('save')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('sheet')).toBeNull(), { timeout: 3000 });
  });

  it('shows the new item when it is opened again while it was sliding away', async () => {
    const view = await render(<Sheet item="Coffee" />);
    await view.rerender(<Sheet item={null} />);
    await view.rerender(<Sheet item="Rent" />);
    expect(screen.getByTestId('content')).toHaveTextContent('About Rent');
    await slideAway();
    expect(screen.getByTestId('content')).toHaveTextContent('About Rent');
  });

  it('has a close button on a wide screen, where there is nothing to drag', async () => {
    mockWidth = 1280;
    const onClose = jest.fn();
    await render(<Sheet item="Coffee" onClose={onClose} />);
    const close = within(screen.getByTestId('sheet')).getByLabelText('Close');
    await fireEvent.press(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks once more with the way out on the left, where Delete stood', async () => {
    const onConfirm = jest.fn();
    const onKeep = jest.fn();
    await render(
      <SheetConfirm
        question="Delete it for good?"
        label="Delete"
        onConfirm={onConfirm}
        onKeep={onKeep}
        testID="delete"
      />,
    );
    expect(screen.getByTestId('delete-confirm')).toHaveTextContent('Delete it for good?');
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
      'Keep it',
      'Delete',
    ]);
    await fireEvent.press(screen.getByTestId('delete-keep'));
    await fireEvent.press(screen.getByTestId('delete'));
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
