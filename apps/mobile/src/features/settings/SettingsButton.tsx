import { useContext } from 'react';
import { IconButton } from '../../design/components/Button';
import { comeFrom, OnTab } from '../../navigation/cameFrom';
import { goTo, goToScreen } from '../../navigation/navigate';
import { SETTINGS_LIST } from '../../navigation/settingsPages';

/**
 * The gear at the top right of every page on a phone. From a tab it opens the
 * Settings that is built already. Over a page opened from a tab it is a page of
 * its own, so that Back returns to where you were.
 */
export function SettingsButton() {
  const tab = useContext(OnTab);
  return (
    <IconButton
      icon="settings"
      accessibilityLabel="Settings"
      onPress={() => {
        if (tab === null) {
          goTo(SETTINGS_LIST);
          return;
        }
        comeFrom(tab);
        goToScreen('/settings');
      }}
      testID="open-settings"
    />
  );
}
