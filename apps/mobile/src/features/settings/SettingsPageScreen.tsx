import { useLocalSearchParams } from 'expo-router';
import { isSettingsPage } from '../../navigation/settingsPages';
import { SettingsScreen } from './SettingsScreen';

/** /settings/<page>: one page of Settings, or the whole list when there is no such page. */
export function SettingsPageScreen() {
  const { page: asked } = useLocalSearchParams<{ page: string }>();
  // The exchange rates had a page of their own once.
  const page = asked === 'rates' ? 'display' : asked;
  return <SettingsScreen page={isSettingsPage(page) ? page : undefined} />;
}
