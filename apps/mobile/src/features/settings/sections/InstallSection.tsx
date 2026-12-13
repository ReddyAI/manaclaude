import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { IconBadge } from '../../../design/components/Decor';
import { ListRow } from '../../../design/components/ListRow';
import { Text } from '../../../design/components/Text';
import { SettingsGroup } from '../SettingsRow';
import { IOS_STEPS, installState, readBrowserInfo, type BrowserInfo } from '../install';

const SUBTITLE = {
  installed: 'Running from your home screen',
  'ios-safari': 'Add Billionaire to your home screen to use it like an app',
  'ios-other': 'Open this page in Safari to add it to your home screen',
  'other-browser': 'On an iPhone or iPad, open this site in Safari to add it to the home screen',
} as const;

/**
 * Web only: how to put the web app on an iPhone or iPad home screen, where it opens full
 * screen like an app. The Android build never shows this.
 */
export function InstallSection({ info = readBrowserInfo() }: { info?: BrowserInfo | null }) {
  const state = installState(info);
  if (state === 'native') return null;
  const showSteps = state === 'ios-safari' || state === 'ios-other';
  return (
    <SettingsGroup title="iPhone and iPad">
      <ListRow
        title="Home-screen app"
        subtitle={SUBTITLE[state]}
        leading={<IconBadge icon="smartphone" color="c2" />}
        testID="settings-install"
      />
      {showSteps ? (
        <View style={styles.steps} testID="settings-install-steps">
          {IOS_STEPS.map((step, i) => (
            <Text key={step} variant="caption" tone="muted">
              {`${i + 1}. ${step}`}
            </Text>
          ))}
        </View>
      ) : null}
    </SettingsGroup>
  );
}

const styles = StyleSheet.create((theme) => ({
  steps: {
    gap: theme.space.xs,
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.md,
  },
}));
