import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { goTo } from '../../../navigation/navigate';

/** The row that opens Activity: who changed what, and what it was before. */
export function ActivityRow() {
  const ready = isBackendReady(useBackendConfig());
  return (
    <ListRow
      title="Activity"
      subtitle={ready ? 'Who changed what, and what it was before' : 'Needs the backend'}
      leading={<IconBadge icon="list" color="c1" />}
      onPress={() => goTo('/activity')}
      showChevron
      testID="settings-activity"
    />
  );
}
