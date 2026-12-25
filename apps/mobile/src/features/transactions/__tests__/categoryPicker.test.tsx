import { fireEvent, render, screen } from '@testing-library/react-native';
import { getFinance } from '../../../data/store';
import { CategoryPicker } from '../CategoryPicker';
import { resetFinance } from './helpers';

jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

const search = (text: string) => fireEvent.changeText(screen.getByTestId('category-search'), text);

describe('picking a category', () => {
  beforeEach(() => {
    resetFinance();
  });

  it('narrows the list as you type, and Enter picks the first one', async () => {
    const onPick = jest.fn();
    await render(<CategoryPicker visible onClose={() => {}} onPick={onPick} />);
    expect(screen.getByTestId('category-cat_groceries')).toBeTruthy();
    expect(screen.getByTestId('category-cat_coffee')).toBeTruthy();
    await search(' COFF');
    expect(screen.getByTestId('category-cat_coffee')).toBeTruthy();
    expect(screen.queryByTestId('category-cat_groceries')).toBeNull();
    await fireEvent(screen.getByTestId('category-search'), 'submitEditing');
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat_coffee' }));
  });

  it('says so when nothing matches, and Enter then picks nothing', async () => {
    const onPick = jest.fn();
    await render(<CategoryPicker visible onClose={() => {}} onPick={onPick} />);
    await search('zzz');
    expect(screen.getByTestId('category-none')).toHaveTextContent('No category called "zzz".');
    await fireEvent(screen.getByTestId('category-search'), 'submitEditing');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('starts with the whole list each time it opens', async () => {
    const picker = (visible: boolean) => (
      <CategoryPicker visible={visible} onClose={() => {}} onPick={() => {}} />
    );
    const view = await render(picker(true));
    await search('coffee');
    await view.rerender(picker(false));
    await view.rerender(picker(true));
    expect(screen.getByTestId('category-search').props.value).toBe('');
    expect(screen.getByTestId('category-cat_groceries')).toBeTruthy();
  });

  it('puts each group under its name, spending first', async () => {
    const { categories, categoryGroups } = getFinance();
    await render(<CategoryPicker visible onClose={() => {}} onPick={() => {}} />);
    const text = JSON.stringify(screen.toJSON());
    const at = (name: string) => text.indexOf(`"${name}"`);
    const nameOf = (id: string) => categories.find((c) => c.id === id)!.name;
    const groupOf = (id: string) =>
      categoryGroups.find((g) => g.id === categories.find((c) => c.id === id)!.groupId)!.name;
    expect(at(groupOf('cat_groceries'))).toBeGreaterThan(-1);
    expect(at(groupOf('cat_groceries'))).toBeLessThan(at(nameOf('cat_groceries')));
    const pay = categories.find((c) => c.kind === 'income' && !c.archived)!;
    expect(at(nameOf('cat_groceries'))).toBeLessThan(at(groupOf(pay.id)));
    expect(at(groupOf(pay.id))).toBeLessThan(at(pay.name));
    // Searching shows only what matches, without headings.
    await search('groceries');
    expect(screen.queryByText(groupOf('cat_groceries'))).toBeNull();
  });

  it('has no search field for a handful of categories', async () => {
    const few = getFinance().categories.slice(0, 3);
    await render(<CategoryPicker visible onClose={() => {}} onPick={() => {}} categories={few} />);
    expect(screen.queryByTestId('category-search')).toBeNull();
    expect(screen.getAllByTestId(/^category-cat_/)).toHaveLength(3);
  });
});
