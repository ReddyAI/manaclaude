import { createContext, use, type ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { SettingSpot } from './find/SettingSpot';
import { settingOf, type SettingId } from './find/settingsIndex';

/** The title of the settings page on screen, so a group of the same name doesn't repeat it. */
export const SettingsPageTitle = createContext<string | null>(null);

/** One setting: label and help text on the left, the control on the right or below. */
export function SettingsRow({
  id,
  label = id && settingOf(id).name,
  description = id && settingOf(id).help,
  control,
  below = false,
  tone = 'muted',
  testID,
}: {
  /** Its place in the search (find/settingsIndex.ts), which has its words as well. */
  id?: SettingId;
  /** Where the row says it in another way than the search does. */
  label?: string;
  description?: string;
  control: ReactNode;
  /** Put the control under the text (segmented controls). */
  below?: boolean;
  /** The colour of the help text, when it says what went wrong. */
  tone?: 'muted' | 'danger';
  /** Of the help text. */
  testID?: string;
}) {
  const row = (
    <View style={styles.row(below)}>
      <View style={styles.text(below)}>
        <Text variant="bodyStrong">{label}</Text>
        {description ? (
          <Text variant="caption" tone={tone} testID={testID}>
            {description}
          </Text>
        ) : null}
      </View>
      {control}
    </View>
  );
  return id ? <SettingSpot id={id}>{row}</SettingSpot> : row;
}

export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const page = use(SettingsPageTitle);
  return <Section title={title === page ? undefined : title}>{children}</Section>;
}

const styles = StyleSheet.create((theme) => ({
  row: (below: boolean) => ({
    flexDirection: below ? 'column' : 'row',
    alignItems: below ? 'stretch' : 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
  }),
  // Beside a control the text takes the room left over; above one it takes its own height.
  text: (below: boolean) => ({ flex: below ? undefined : 1, gap: theme.space.xxs }),
}));
