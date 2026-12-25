import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { goTo } from '../../../navigation/navigate';

/**
 * The rows that open the categories, rules and shared costs screens. The
 * first two are kept by the Worker, so they say so when no backend is set.
 */
export function OrganizeRows() {
  const ready = isBackendReady(useBackendConfig());
  const needs = ready ? undefined : 'Needs the backend';
  return (
    <>
      <ListRow
        title="Categories"
        subtitle={needs ?? 'Add, rename, archive, reorder, leave out of budgets'}
        leading={<IconBadge icon="tag" color="c3" />}
        onPress={() => goTo('/categories')}
        showChevron
        testID="settings-categories"
      />
      <ListRow
        title="Rules"
        subtitle={needs ?? 'Set the category, name or kind of matching transactions'}
        leading={<IconBadge icon="funnel" color="c6" />}
        onPress={() => goTo('/rules')}
        showChevron
        testID="settings-rules"
      />
      <ListRow
        title="Shared costs"
        subtitle="People you split with, what is always shared, who owes what"
        leading={<IconBadge icon="users" color="c5" />}
        onPress={() => goTo('/shared')}
        showChevron
        testID="settings-shared"
      />
    </>
  );
}
