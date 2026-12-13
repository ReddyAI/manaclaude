import { COLOR_SLOTS, type CategoryIcon, type ColorSlot } from '@manaclaude/shared';
import { Pressable, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Icon } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { CATEGORY_ICONS } from './categories';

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
      <VStack gap="sm">
        <Text variant="label" tone="muted">
          Colour
        </Text>
        <HStack gap="xs" wrap>
          {COLOR_SLOTS.map((slot, i) => (
            <Pressable
              key={slot}
              accessibilityRole="radio"
              accessibilityLabel={`Colour ${i + 1}`}
              accessibilityState={{ checked: slot === color }}
              onPress={() => onColor(slot)}
              testID={`${testPrefix}-color-${slot}`}
            >
              <View style={styles.swatch(slot, slot === color)} />
            </Pressable>
          ))}
        </HStack>
      </VStack>
      <VStack gap="sm">
        <Text variant="label" tone="muted">
          Icon
        </Text>
        <HStack gap="xs" wrap>
          {CATEGORY_ICONS.map((key) => (
            <Pressable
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
            </Pressable>
          ))}
        </HStack>
      </VStack>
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
