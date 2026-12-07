import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { goTo } from '../../planning/navigate';
import { SettingsGroup } from '../SettingsRow';

/** The way to Status and updates: versions, a newer APK or Worker release, scheduled work. */
export function StatusSection() {
  const ready = isBackendReady(useBackendConfig());
  return (
    <SettingsGroup title="Status">
      <ListRow
        title="Status and updates"
        subtitle={
          ready
            ? 'Versions, a newer app or Worker release, night jobs and rates'
            : 'Needs the backend (Settings, Backend)'
        }
        leading={<IconBadge icon="refresh-cw" color="c3" />}
        onPress={() => goTo('/status')}
        showChevron
        testID="settings-status"
      />
    </SettingsGroup>
  );
}
