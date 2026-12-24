import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { goTo } from '../../../navigation/navigate';

/**
 * The rows that open the categories and rules screens. Both are kept by the
 * Worker, so the rows say so when no backend is set.
 */
export function OrganizeRows() {
  const ready = isBackendReady(useBackendConfig());
  const needs = ready ? undefined : 'Needs the backend';
  return (
    <>
      <ListRow
        title="Categories"
        subtitle={needs ?? 'Add, rename, archive, reorder, leave out of budgets'}
        subtitleLines={2}
        leading={<IconBadge icon="tag" color="c3" />}
        onPress={() => goTo('/categories')}
        showChevron
        testID="settings-categories"
      />
      <ListRow
        title="Rules"
        subtitle={needs ?? 'Set the category, name or kind of matching transactions'}
        subtitleLines={2}
        leading={<IconBadge icon="funnel" color="c6" />}
        onPress={() => goTo('/rules')}
        showChevron
        testID="settings-rules"
      />
    </>
  );
}
