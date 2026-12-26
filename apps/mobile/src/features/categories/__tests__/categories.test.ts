import { freeColor, type Category, type CategoryGroup } from '@manaclaude/shared';
import {
  categoryReorder,
  groupNameProblem,
  moveId,
  nameProblem,
  orderAtEnd,
  sectionCategories,
} from '../categories';

/** Invented categories in the shape GET /v1/categories sends. */
const cat = (id: string, patch: Partial<Category> = {}): Category => ({
  id,
  name: id.replace('cat_', ''),
  groupId: 'grp_food',
  kind: 'expense',
  icon: 'tag',
  color: 'c1',
  excludeFromBudget: false,
  archived: false,
  order: 0,
  ...patch,
});
const GROUPS: CategoryGroup[] = [
  { id: 'grp_food', name: 'Food', kind: 'expense', order: 2 },
  { id: 'grp_income', name: 'Income', kind: 'income', order: 0 },
  { id: 'grp_empty', name: 'Pets', kind: 'expense', order: 5 },
];

describe('sectionCategories', () => {
  it('lists groups in their order, empty ones too, then the archived categories', () => {
    const { sections, archived } = sectionCategories(
      [
        cat('cat_b', { order: 2 }),
        cat('cat_a', { order: 1 }),
        cat('cat_pay', { groupId: 'grp_income', kind: 'income' }),
        cat('cat_old', { archived: true }),
      ],
      GROUPS,
    );
    expect(sections.map((s) => s.title)).toEqual(['Income', 'Food', 'Pets']);
    expect(sections[1]!.active.map((c) => c.id)).toEqual(['cat_a', 'cat_b']);
    expect(sections[2]!.active).toEqual([]);
    expect(archived.map((c) => c.id)).toEqual(['cat_old']);
  });

  it('puts a category whose group is not on this device under its own section, closed to adding', () => {
    const { sections } = sectionCategories([cat('cat_x', { groupId: 'grp_gone' })], GROUPS);
    const other = sections.find((s) => s.groupId === 'grp_gone')!;
    expect(other).toMatchObject({ title: 'Other group', known: false, kind: null });
    expect(other.active.map((c) => c.id)).toEqual(['cat_x']);
  });
});

describe('categoryReorder', () => {
  const list = [
    cat('cat_a', { order: 10 }),
    cat('cat_old', { order: 15, archived: true }),
    cat('cat_b', { order: 20 }),
    cat('cat_c', { order: 30 }),
    cat('cat_pay', { groupId: 'grp_income', kind: 'income' }),
  ];

  it('names every category of the group, archived ones last', () => {
    expect(categoryReorder(list, 'grp_food', 'cat_b', -1)).toEqual([
      'cat_b',
      'cat_a',
      'cat_c',
      'cat_old',
    ]);
    expect(categoryReorder(list, 'grp_food', 'cat_b', 1)).toEqual([
      'cat_a',
      'cat_c',
      'cat_b',
      'cat_old',
    ]);
  });

  it('keeps the order at either end or for an unknown id', () => {
    const same = ['cat_a', 'cat_b', 'cat_c', 'cat_old'];
    expect(categoryReorder(list, 'grp_food', 'cat_a', -1)).toEqual(same);
    expect(categoryReorder(list, 'grp_food', 'cat_c', 1)).toEqual(same);
    expect(categoryReorder(list, 'grp_food', 'cat_x', 1)).toEqual(same);
  });
});

describe('groupNameProblem', () => {
  it('needs a name not used by another group of the same kind', () => {
    expect(groupNameProblem('  ', GROUPS, 'expense')).toBe('Type a name.');
    expect(groupNameProblem('food', GROUPS, 'expense')).toBe(
      'There is already a group called "Food".',
    );
    expect(groupNameProblem('Food', GROUPS, 'income')).toBeNull();
    expect(groupNameProblem('Food', GROUPS, 'expense', 'grp_food')).toBeNull();
    expect(groupNameProblem('x'.repeat(61), GROUPS, 'expense')).toMatch(/at most 60/);
  });
});

describe('moveId', () => {
  it('swaps with the neighbour', () => {
    expect(moveId(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
  });
});

describe('a new category', () => {
  it('goes after the others in its group', () => {
    expect(orderAtEnd([cat('a', { order: 3 }), cat('b', { order: 7 })])).toBe(8);
    expect(orderAtEnd([])).toBeUndefined();
  });

  it('gets a colour the group does not use yet', () => {
    expect(freeColor([cat('a', { color: 'c1' }), cat('b', { color: 'c2' })])).toBe('c3');
  });
});

describe('nameProblem', () => {
  const all = [
    cat('cat_a', { name: 'Groceries' }),
    cat('cat_old', { name: 'Snacks', archived: true }),
  ];

  it('needs a name of at most 60 characters after trimming', () => {
    expect(nameProblem('   ', all, 'grp_food')).toBe('Type a name.');
    expect(nameProblem('x'.repeat(61), all, 'grp_food')).toMatch(/at most 60/);
    expect(nameProblem(` ${'x'.repeat(60)} `, all, 'grp_food')).toBeNull();
  });

  it('refuses a name the group already has, pointing to an archived one', () => {
    expect(nameProblem('groceries ', all, 'grp_food')).toMatch(/already has "Groceries"/);
    expect(nameProblem('snacks', all, 'grp_food')).toMatch(/archived.*Bring it back/);
    expect(nameProblem('Groceries', all, 'grp_income')).toBeNull();
    expect(nameProblem('Groceries', all, 'grp_food', 'cat_a')).toBeNull();
  });
});
