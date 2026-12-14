import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { goTo } from '../../planning/navigate';
import { SettingsGroup } from '../SettingsRow';

/** The way to gift cards and passes, which the Worker keeps. */
export function PassesSection() {
  const ready = isBackendReady(useBackendConfig());
  return (
    <SettingsGroup title="Wallet">
      <ListRow
        title="Gift cards and passes"
        subtitle={
          ready ? 'Balances, barcodes and expiry dates' : 'Needs the backend (Settings, Backend)'
        }
        leading={<IconBadge icon="ticket" color="c11" />}
        onPress={() => goTo('/passes')}
        showChevron
        testID="settings-passes"
      />
    </SettingsGroup>
  );
}
