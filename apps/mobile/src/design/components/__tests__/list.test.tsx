import { FlashList } from '@shopify/flash-list';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { List, ListCell } from '../List';

jest.mock('@shopify/flash-list', () => ({ FlashList: jest.fn(() => null) }));

const size = { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 56 } } };

it('drops the size of a row that is gone', async () => {
  const onLayout = jest.fn(() => {
    throw new Error('index out of bounds, not enough layouts');
  });
  await render(<ListCell testID="row" onLayout={onLayout} />);
  await fireEvent(screen.getByTestId('row'), 'layout', size);
  expect(onLayout).toHaveBeenCalledWith(size);
});

it('lets every other problem through', async () => {
  const onLayout = () => {
    throw new Error('something else');
  };
  await render(<ListCell testID="row" onLayout={onLayout} />);
  await expect(fireEvent(screen.getByTestId('row'), 'layout', size)).rejects.toThrow(
    'something else',
  );
});

it('answers for a row past the end, which no list expects to be asked about', async () => {
  interface Item {
    id: string;
    type: string;
  }
  await render(
    <List<Item>
      data={[{ id: 'a', type: 'header' }]}
      keyExtractor={(i) => i.id}
      getItemType={(i) => i.type}
      renderItem={({ item }) => <>{item.id}</>}
    />,
  );
  const asked = jest.mocked(FlashList).mock.lastCall![0] as unknown as {
    keyExtractor: (item: Item | undefined, index: number) => string;
    getItemType: (item: Item | undefined, index: number) => string | undefined;
    renderItem: (info: { item: Item | undefined; index: number }) => unknown;
  };
  const first = { id: 'a', type: 'header' };
  expect(asked.keyExtractor(first, 0)).toBe('a');
  expect(asked.getItemType(first, 0)).toBe('header');
  expect(asked.renderItem({ item: first, index: 0 })).not.toBeNull();

  expect(asked.keyExtractor(undefined, 7)).toBe('gone-7');
  expect(asked.getItemType(undefined, 7)).toBeUndefined();
  expect(asked.renderItem({ item: undefined, index: 7 })).toBeNull();
});

it('leaves room below the last row in a way FlashList understands', async () => {
  const below = () =>
    jest.mocked(FlashList).mock.lastCall![0].contentContainerStyle as
      | { paddingBottom: number }
      | undefined;
  await render(<List data={[]} renderItem={null} />);
  expect(below()).toBeUndefined();
  await render(<List data={[]} renderItem={null} room="page" />);
  const page = below()!.paddingBottom;
  await render(<List data={[]} renderItem={null} room="corner" />);
  expect(page).toBeGreaterThan(0);
  // Two buttons, one above the other, need more than the bar.
  expect(below()!.paddingBottom).toBeGreaterThan(page);
});
