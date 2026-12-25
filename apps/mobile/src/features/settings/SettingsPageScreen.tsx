import { useLocalSearchParams } from 'expo-router';
import { isSettingsPage } from '../../navigation/settingsPages';
import { SettingsScreen } from './SettingsScreen';

/** /settings/<page>: one page of Settings, or the whole list when there is no such page. */
export function SettingsPageScreen() {
  const { page } = useLocalSearchParams<{ page: string }>();
  return <SettingsScreen page={isSettingsPage(page) ? page : undefined} />;
}
