import { COLOR_SLOTS, type CategoryIcon, type ColorSlot } from '@manaclaude/shared';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { ChipSet, FormGroup } from '../../design/components/Form';
import { Icon } from '../../design/components/Icon';
import { CATEGORY_ICONS } from './categories';
import { Press } from '../../design/components/Press';

/** The colour and icon of a category, for a new one and for changing one. */
export function LookPicker({
  color,
  icon,
  onColor,
  onIcon,
  testPrefix,
}: {
  color: ColorSlot;
  icon: CategoryIcon;
  onColor: (c: ColorSlot) => void;
  onIcon: (i: CategoryIcon) => void;
  testPrefix: string;
}) {
  return (
    <>
      <FormGroup label="Colour">
        <ChipSet>
          {COLOR_SLOTS.map((slot, i) => (
            <Press
              key={slot}
              accessibilityRole="radio"
              accessibilityLabel={`Colour ${i + 1}`}
              accessibilityState={{ checked: slot === color }}
              onPress={() => onColor(slot)}
              testID={`${testPrefix}-color-${slot}`}
            >
              <View style={styles.swatch(slot, slot === color)} />
            </Press>
          ))}
        </ChipSet>
      </FormGroup>
      <FormGroup label="Icon">
        <ChipSet>
          {CATEGORY_ICONS.map((key) => (
            <Press
              key={key}
              accessibilityRole="radio"
              accessibilityLabel={`Icon ${key}`}
              accessibilityState={{ checked: key === icon }}
              onPress={() => onIcon(key)}
              testID={`${testPrefix}-icon-${key}`}
            >
              <View style={styles.iconCell(key === icon)}>
                <Icon name={key} size="sm" tone={key === icon ? 'accent' : 'muted'} />
              </View>
            </Press>
          ))}
        </ChipSet>
      </FormGroup>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  swatch: (slot: ColorSlot, selected: boolean) => ({
    width: theme.size.touchTarget,
    height: theme.size.touchTarget,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.category[slot],
    borderWidth: selected ? theme.size.focusRing : theme.size.hairline,
    borderColor: selected ? theme.colors.text : theme.colors.border,
  }),
  iconCell: (selected: boolean) => ({
    width: theme.size.touchTarget,
    height: theme.size.touchTarget,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: selected ? theme.size.focusRing : theme.size.hairline,
    borderColor: selected ? theme.colors.accent : theme.colors.border,
  }),
}));
