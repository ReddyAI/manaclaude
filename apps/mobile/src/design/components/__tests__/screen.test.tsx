import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { goBack } from '../../../navigation/navigate';
import { PageTrail } from '../../pageTrail';
import { Columns, splitEvenly } from '../Columns';
import { Screen } from '../Screen';

let mockWidth = 412;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 900, scale: 1, fontScale: 1 }),
}));
jest.mock('../../../navigation/navigate', () => ({ goBack: jest.fn(), goTo: jest.fn() }));

const PHONE = 412;
const WIDE = 1280;

function Page({ back }: { back?: string }) {
  return (
    <PageTrail.Provider value={<Text testID="trail">Accounts / Add account</Text>}>
      <Screen title="Add account" back={back} backLabel="Back to accounts">
        <Text>Banks</Text>
      </Screen>
    </PageTrail.Provider>
  );
}

describe('Screen', () => {
  afterEach(() => {
    mockWidth = PHONE;
    jest.clearAllMocks();
  });

  it('has a back arrow on a phone, which knows where to go', async () => {
    await render(<Page back="/accounts" />);
    expect(screen.queryByTestId('trail')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Back to accounts'));
    expect(goBack).toHaveBeenCalledWith('/accounts');
  });

  it('shows the trail in place of the arrow in a wide browser window', async () => {
    mockWidth = WIDE;
    await render(<Page back="/accounts" />);
    expect(screen.getByTestId('trail')).toBeTruthy();
    expect(screen.queryByTestId('back-action')).toBeNull();
  });

  it('keeps the arrow on a wide screen without a trail, such as a tablet', async () => {
    mockWidth = WIDE;
    await render(
      <Screen title="Add account" back="/accounts">
        <Text>Banks</Text>
      </Screen>,
    );
    expect(screen.getByTestId('back-action')).toBeTruthy();
  });

  it('shows neither on a main page', async () => {
    mockWidth = WIDE;
    await render(<Page />);
    expect(screen.queryByTestId('trail')).toBeNull();
    expect(screen.queryByTestId('back-action')).toBeNull();
  });
});

describe('Columns', () => {
  afterEach(() => {
    mockWidth = PHONE;
  });
  const order = () => screen.getAllByText(/^(main|side)$/).map((t) => t.props.children as string);

  it('runs one under the other on a phone, the side first when asked', async () => {
    const { rerender } = await render(
      <Columns main={<Text>main</Text>} side={<Text>side</Text>} />,
    );
    expect(order()).toEqual(['main', 'side']);
    await rerender(<Columns sideFirst main={<Text>main</Text>} side={<Text>side</Text>} />);
    expect(order()).toEqual(['side', 'main']);
  });

  it('always has the main column first where both fit', async () => {
    mockWidth = WIDE;
    await render(<Columns sideFirst main={<Text>main</Text>} side={<Text>side</Text>} />);
    expect(order()).toEqual(['main', 'side']);
  });
});

describe('splitEvenly', () => {
  it('puts each block in the shorter column, in reading order', () => {
    const blocks = [
      { weight: 5, node: 'housing' },
      { weight: 3, node: 'food' },
      { weight: 1, node: 'transport' },
      { weight: 1, node: 'health' },
      { weight: 2, node: 'fun' },
    ];
    expect(splitEvenly(blocks)).toEqual([
      ['housing', 'fun'],
      ['food', 'transport', 'health'],
    ]);
  });

  it('copes with one block and with none', () => {
    expect(splitEvenly([{ weight: 1, node: 'only' }])).toEqual([['only'], []]);
    expect(splitEvenly([])).toEqual([[], []]);
  });
});
