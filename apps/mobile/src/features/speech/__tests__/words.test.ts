import { createSampleData } from '@manaclaude/shared/sample';
import { together, yourNames } from '../words';

it('puts what is said after what was typed, up to the longest there can be', () => {
  expect(together('', 'Add $12 for lunch')).toBe('Add $12 for lunch');
  expect(together('Add $12 ', 'for lunch')).toBe('Add $12 for lunch');
  expect(together('Add $12', 'for lunch', 10)).toBe('Add $12 fo');
});

it('tells the recognizer your people, accounts and usual shops, each once and not too many', () => {
  const data = createSampleData();
  const tags = [
    ...data.tags,
    { id: 'tag_person_1', name: 'Zubin', color: data.categories[0]!.color },
  ];
  const [often, seldom] = ['Often Mart', 'Seldom Mart'];
  const shops = Array.from({ length: 200 }, (_, i) => ({
    ...data.transactions[0]!,
    name: i < 120 ? often : `${seldom} ${i}`,
  }));
  const names = yourNames({ tags, accounts: data.accounts, transactions: shops });
  expect(names).toContain('Zubin');
  expect(names).toContain(data.accounts[0]!.name);
  expect(names).toContain(often);
  expect(names.filter((n) => n === often)).toHaveLength(1);
  expect(names.filter((n) => n.startsWith(seldom)).length).toBeLessThan(60);
  expect(new Set(names).size).toBe(names.length);
  expect(names.length).toBeLessThanOrEqual(100);
  expect(names).not.toContain('');
});
