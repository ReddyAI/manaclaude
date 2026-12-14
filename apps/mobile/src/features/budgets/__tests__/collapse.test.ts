import { allCollapsed, budgetGroupKey, setAllCollapsed, toggleCollapsed } from '../collapse';

describe('budget group folding', () => {
  it('keys Flex groups apart from category groups', () => {
    expect(budgetGroupKey('grp_food', false)).toBe('grp_food');
    expect(budgetGroupKey('fixed', true)).toBe('flex:fixed');
  });

  it('toggles one group', () => {
    expect(toggleCollapsed(undefined, 'a')).toEqual(['a']);
    expect(toggleCollapsed(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleCollapsed(['b'], 'a')).toEqual(['b', 'a']);
  });

  it('knows when every shown group is folded', () => {
    expect(allCollapsed(['a', 'b', 'x'], ['a', 'b'])).toBe(true);
    expect(allCollapsed(['a'], ['a', 'b'])).toBe(false);
    expect(allCollapsed(undefined, [])).toBe(false);
  });

  it('folds or opens all shown groups and keeps the others', () => {
    expect(setAllCollapsed(['x', 'a'], ['a', 'b'], true)).toEqual(['x', 'a', 'b']);
    expect(setAllCollapsed(['x', 'a', 'b'], ['a', 'b'], false)).toEqual(['x']);
    expect(setAllCollapsed(undefined, ['a'], true)).toEqual(['a']);
  });
});
