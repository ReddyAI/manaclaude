import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { goTo } from '../../../navigation/navigate';

/** The row that opens Status and updates: versions, a newer APK or Worker release, scheduled work. */
export function StatusRow() {
  const ready = isBackendReady(useBackendConfig());
  return (
    <ListRow
      title="Status and updates"
      subtitle={
        ready
          ? 'Versions, a newer app or backend release, night jobs and rates'
          : 'Needs the backend'
      }
      leading={<IconBadge icon="refresh-cw" color="c3" />}
      onPress={() => goTo('/status')}
      showChevron
      testID="settings-status"
    />
  );
}
