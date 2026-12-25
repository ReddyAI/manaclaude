import { View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { useWide } from '../../design/components/Columns';
import { IconBadge } from '../../design/components/Decor';
import { VStack } from '../../design/components/Layout';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { updateSettings, useSettings } from '../../data/settingsStore';
import { arrange, CARD_NAMES, homeOrder, otherCards, type DashboardCardId } from './cardOrder';

/**
 * Which cards Home shows and in which order. Every tap counts at once, so
 * Home behind the sheet already shows it.
 */
export function HomeCardsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const settings = useSettings();
  const wide = useWide();
  const shown = homeOrder(settings);
  const others = otherCards(shown);
  const changed =
    (settings.homeCards?.order.length ?? 0) > 0 || (settings.dashboardGoals?.length ?? 0) > 0;

  const save = (next: readonly DashboardCardId[]) => {
    haptic('selection');
    updateSettings({ homeCards: arrange(next) });
  };
  const move = (from: number, by: number) => {
    const next = [...shown];
    next.splice(from + by, 0, ...next.splice(from, 1));
    save(next);
  };

  const row = (id: DashboardCardId, buttons: React.ReactNode) => {
    const card = CARD_NAMES[id];
    return (
      <Animated.View key={id} layout={LinearTransition} entering={FadeIn} exiting={FadeOut}>
        <View style={styles.row} testID={`home-card-${id}`}>
          <IconBadge icon={card.icon} color={card.color} size="sm" />
          <View style={styles.text}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {card.label}
            </Text>
            <Text variant="caption" tone="muted" numberOfLines={2}>
              {card.about}
            </Text>
          </View>
          {buttons}
        </View>
      </Animated.View>
    );
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Cards on Home"
      footer={
        <SheetActions
          aside={
            changed ? (
              <Button
                label="Usual cards"
                variant="secondary"
                accessibilityLabel="Go back to the usual cards"
                onPress={() => {
                  haptic('selection');
                  updateSettings({ homeCards: { order: [], hidden: [] }, dashboardGoals: [] });
                }}
                testID="home-cards-reset"
              />
            ) : undefined
          }
        >
          <Button label="Done" onPress={onClose} fullWidth testID="home-cards-done" />
        </SheetActions>
      }
      testID="home-cards-sheet"
    >
      <VStack gap="lg">
        <VStack gap="xs">
          {shown.length === 0 ? (
            <Text variant="body" tone="muted">
              Only the number at the top is left. Add a card below.
            </Text>
          ) : null}
          {shown.map((id, i) =>
            row(
              id,
              <View style={styles.buttons}>
                <IconButton
                  icon="arrow-up"
                  size="sm"
                  accessibilityLabel={`Move ${CARD_NAMES[id].label} up`}
                  disabled={i === 0}
                  onPress={() => move(i, -1)}
                  testID={`home-card-up-${id}`}
                />
                <IconButton
                  icon="arrow-down"
                  size="sm"
                  accessibilityLabel={`Move ${CARD_NAMES[id].label} down`}
                  disabled={i === shown.length - 1}
                  onPress={() => move(i, 1)}
                  testID={`home-card-down-${id}`}
                />
                <IconButton
                  icon="x"
                  size="sm"
                  tone="muted"
                  accessibilityLabel={`Take ${CARD_NAMES[id].label} off Home`}
                  onPress={() => save(shown.filter((x) => x !== id))}
                  testID={`home-card-hide-${id}`}
                />
              </View>,
            ),
          )}
          {wide && shown.length > 0 ? (
            <Text variant="caption" tone="muted">
              On a wide screen, lists of transactions go under the chart and the rest beside it.
            </Text>
          ) : null}
        </VStack>
        {others.length > 0 ? (
          <VStack gap="xs">
            <Text variant="label" tone="muted">
              Not on Home
            </Text>
            {others.map((id) =>
              row(
                id,
                <Button
                  label="Add"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel={`Add ${CARD_NAMES[id].label}`}
                  onPress={() => save([...shown, id])}
                  testID={`home-card-show-${id}`}
                />,
              ),
            )}
          </VStack>
        ) : null}
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    minHeight: theme.size.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
  },
  text: { flex: 1, gap: theme.space.xxs },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: theme.space.xs },
}));
