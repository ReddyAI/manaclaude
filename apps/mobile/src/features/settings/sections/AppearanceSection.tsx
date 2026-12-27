import { useState } from 'react';
import { View } from 'react-native';
import { LOOKS, PALETTES, type Look } from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { SegmentedControl, Switch } from '../../../design/components/Controls';
import { Text } from '../../../design/components/Text';
import { ListRow } from '../../../design/components/ListRow';
import { PALETTE_COLORS, PALETTE_LABELS } from '../../../design/palettes';
import { LOOK_LABELS, LOOK_TOKENS } from '../../../design/tokens';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { useVibration } from '../../../data/vibration';
import { SettingSpot } from '../find/SettingSpot';
import { SettingsGroup, SettingsRow } from '../SettingsRow';
import { VibrationSheet, vibrationSummary } from '../VibrationSheet';
import { Press } from '../../../design/components/Press';

/** Look, colours, light or dark, and vibrations. */
export function AppearanceSection() {
  const settings = useSettings();
  const { theme } = useUnistyles();
  const vibration = useVibration();
  const [feeling, setFeeling] = useState(false);
  const palette = settings.palette ?? PALETTES[0];
  return (
    <SettingsGroup title="Appearance">
      <SettingSpot id="look">
        <View style={styles.looks}>
          {LOOKS.map((look: Look) => {
            const selected = settings.look === look;
            const c = (look === 'midnight' ? PALETTE_COLORS[palette] : LOOK_TOKENS[look].colors)[
              theme.scheme
            ];
            return (
              <Press
                key={look}
                pressHaptic="selection"
                onPress={() => updateSettings({ look })}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${LOOK_LABELS[look].name} look`}
                style={styles.lookCard(selected)}
                testID={`look-${look}`}
              >
                <View style={styles.preview(c.canvas)}>
                  <View style={styles.previewCard(c.surface, LOOK_TOKENS[look].radius.md)}>
                    <View style={styles.previewBar(c.netWorth, 3)} />
                    <View style={styles.previewBar(c.income, 2)} />
                    <View style={styles.previewBar(c.spending, 1)} />
                  </View>
                </View>
                <Text variant="bodyStrong">{LOOK_LABELS[look].name}</Text>
                <Text variant="caption" tone="muted" testID={`look-${look}-description`}>
                  {LOOK_LABELS[look].description}
                </Text>
              </Press>
            );
          })}
        </View>
      </SettingSpot>
      {settings.look === 'midnight' ? (
        <SettingsRow
          id="palette"
          below
          control={
            <View
              style={styles.palettes}
              accessibilityRole="radiogroup"
              accessibilityLabel="Colours"
            >
              {PALETTES.map((p) => {
                const selected = p === palette;
                const c = PALETTE_COLORS[p][theme.scheme];
                return (
                  <Press
                    key={p}
                    pressHaptic="selection"
                    onPress={() => updateSettings({ palette: p })}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={PALETTE_LABELS[p]}
                    reach={{ label: `Colours: ${PALETTE_LABELS[p]}` }}
                    style={styles.palette}
                    testID={`palette-${p}`}
                  >
                    <View style={styles.swatch(c.canvas, selected)}>
                      <View style={styles.swatchCard(c.surface)} />
                      <View style={styles.swatchAccent(c.accent)} />
                    </View>
                    <Text variant="micro" tone={selected ? 'default' : 'muted'} numberOfLines={1}>
                      {PALETTE_LABELS[p]}
                    </Text>
                  </Press>
                );
              })}
            </View>
          }
        />
      ) : null}
      <SettingsRow
        id="scheme"
        below
        control={
          <SegmentedControl
            accessibilityLabel="Light or dark"
            value={settings.colorScheme}
            onChange={(colorScheme) => updateSettings({ colorScheme })}
            options={[
              { value: 'system', label: 'System', icon: 'monitor' },
              { value: 'light', label: 'Light', icon: 'sun' },
              { value: 'dark', label: 'Dark', icon: 'moon' },
            ]}
          />
        }
      />
      <SettingsRow
        id="vibrations"
        control={
          <Switch
            value={settings.hapticsEnabled}
            onValueChange={(hapticsEnabled) => updateSettings({ hapticsEnabled })}
            accessibilityLabel="Vibrations"
            testID="switch-haptics"
          />
        }
      />
      {vibration && settings.hapticsEnabled ? (
        <SettingSpot id="vibrationKind">
          <ListRow
            title="How it vibrates"
            subtitle={vibrationSummary(vibration)}
            onPress={() => setFeeling(true)}
            showChevron
            testID="open-vibration"
          />
          <VibrationSheet now={vibration} visible={feeling} onClose={() => setFeeling(false)} />
        </SettingSpot>
      ) : null}
    </SettingsGroup>
  );
}

const styles = StyleSheet.create((theme) => ({
  looks: {
    flexDirection: 'row',
    gap: theme.space.sm,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  lookCard: (selected: boolean) => ({
    flex: 1,
    gap: theme.space.xs,
    padding: theme.space.sm,
    borderRadius: theme.radius.md,
    borderWidth: theme.size.focusRing,
    borderColor: selected ? theme.colors.accent : theme.colors.border,
  }),
  palettes: { flexDirection: 'row', gap: theme.space.sm },
  palette: { flex: 1, alignItems: 'center', gap: theme.space.xs },
  swatch: (canvas: string, selected: boolean) => ({
    alignSelf: 'stretch',
    height: theme.size.avatarLg,
    borderRadius: theme.radius.md,
    borderWidth: theme.size.focusRing,
    borderColor: selected ? theme.colors.accent : theme.colors.border,
    backgroundColor: canvas,
    overflow: 'hidden',
  }),
  // The page, a card on it, and what you can tap.
  swatchCard: (surface: string) => ({
    position: 'absolute',
    left: theme.space.xs,
    right: theme.space.xs,
    bottom: 0,
    height: '55%',
    borderTopLeftRadius: theme.radius.sm,
    borderTopRightRadius: theme.radius.sm,
    backgroundColor: surface,
  }),
  swatchAccent: (accent: string) => ({
    position: 'absolute',
    right: theme.space.sm,
    bottom: theme.space.xs,
    width: theme.space.lg,
    height: theme.space.lg,
    borderRadius: theme.radius.pill,
    backgroundColor: accent,
  }),
  preview: (canvas: string) => ({
    height: theme.size.avatarLg * 1.4,
    borderRadius: theme.radius.sm,
    backgroundColor: canvas,
    padding: theme.space.sm,
    justifyContent: 'center',
  }),
  previewCard: (surface: string, radius: number) => ({
    backgroundColor: surface,
    borderRadius: radius,
    padding: theme.space.xs,
    gap: theme.space.xxs,
  }),
  previewBar: (color: string, units: number) => ({
    height: theme.space.xs,
    width: `${units * 30}%` as `${number}%`,
    borderRadius: theme.radius.pill,
    backgroundColor: color,
  }),
}));
