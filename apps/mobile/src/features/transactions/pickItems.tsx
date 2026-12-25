import { useMemo } from 'react';
import { UNCATEGORIZED } from '@manaclaude/shared';
import { useUnistyles } from 'react-native-unistyles';
import { Dot } from '../../design/components/Controls';
import { Avatar, IconBadge } from '../../design/components/Decor';
import type { PickItem } from '../../design/components/PickManySheet';
import { useFinance } from '../../data/store';
import { sortCategories } from './sortCategories';

/** The categories, accounts and tags to pick from in a filter or a bulk edit. */
export function usePickItems(): {
  categories: PickItem[];
  accounts: PickItem[];
  tags: PickItem[];
} {
  const { theme } = useUnistyles();
  const data = useFinance();
  const categories = useMemo(() => {
    const names = new Map(data.categoryGroups.map((g) => [g.id, g.name]));
    const items: PickItem[] = sortCategories(
      data.categories.filter((c) => !c.archived),
      data.categoryGroups,
    ).map((c) => ({
      id: c.id,
      title: c.name,
      group: names.get(c.groupId),
      leading: <IconBadge icon={c.icon} color={c.color} size="sm" />,
    }));
    return [
      { id: UNCATEGORIZED, title: 'No category', leading: <IconBadge icon="circle" size="sm" /> },
      ...items,
    ];
  }, [data.categories, data.categoryGroups]);
  const accounts = useMemo(
    () =>
      data.accounts
        .filter((a) => !a.hidden)
        .map((a) => ({
          id: a.id,
          title: a.name,
          subtitle: [a.institutionName, a.currency].filter(Boolean).join(' · '),
          leading: <Avatar label={a.institutionName ?? a.name} size="sm" />,
        })),
    [data.accounts],
  );
  const tags = useMemo(
    () =>
      data.tags.map((t) => ({
        id: t.id,
        title: t.name,
        leading: <Dot color={theme.colors.category[t.color]} />,
      })),
    [data.tags, theme],
  );
  return { categories, accounts, tags };
}
