import { useRef } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { StyleSheet } from 'react-native-unistyles';
import { Icon } from '../../design/components/Icon';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import type { Lookups } from '../../data/selectors';
import { ConfidencePill } from './ConfidencePill';
import type { ReviewItem } from './reviewQueue';
import { TransactionRow } from './TransactionRow';

export interface SwipeableReviewRowProps {
  item: ReviewItem;
  lookups: Lookups;
  /** Swipe right. */
  onReviewed: (item: ReviewItem) => void;
  /** Swipe left. */
  onSkip: (item: ReviewItem) => void;
  onOpen: (item: ReviewItem) => void;
}

/**
 * One row of the review queue. Swipe right marks it reviewed (confirm
 * haptic), swipe left skips it (it moves to the end of the queue).
 * Uses Gesture Handler's ReanimatedSwipeable.
 */
export function SwipeableReviewRow({
  item,
  lookups,
  onReviewed,
  onSkip,
  onOpen,
}: SwipeableReviewRowProps) {
  const swipeable = useRef<SwipeableMethods>(null);

  const handleOpen = (direction: SwipeDirection) => {
    // Swiping right slides the content right and reveals the left panel.
    if (direction === SwipeDirection.RIGHT) {
      haptic('confirm');
      onReviewed(item);
    } else {
      haptic('tap');
      onSkip(item);
    }
    // Rows are recycled by the list; never hand a half-open row to the next item.
    swipeable.current?.close();
  };

  return (
    <View
      accessible
      accessibilityLabel={`${item.title}, ${item.subtitle}. ${item.skipped ? 'Skipped. ' : ''}Swipe right to mark reviewed, left to skip.`}
      accessibilityActions={[
        { name: 'reviewed', label: 'Mark reviewed' },
        { name: 'skip', label: 'Skip' },
        { name: 'activate', label: 'Open details' },
      ]}
      onAccessibilityAction={(e) => {
        const action = e.nativeEvent.actionName;
        if (action === 'reviewed') handleOpen(SwipeDirection.RIGHT);
        else if (action === 'skip') handleOpen(SwipeDirection.LEFT);
        else onOpen(item);
      }}
    >
      <ReanimatedSwipeable
        ref={swipeable}
        testID={`swipe-${item.txn.id}`}
        friction={1}
        overshootLeft={false}
        overshootRight={false}
        onSwipeableOpen={handleOpen}
        renderLeftActions={(progress) => <Panel kind="reviewed" progress={progress} />}
        renderRightActions={(progress) => <Panel kind="skip" progress={progress} />}
      >
        <View style={styles.content}>
          <TransactionRow
            row={item}
            lookups={lookups}
            onPress={() => onOpen(item)}
            caption={<ConfidencePill item={item} />}
          />
        </View>
      </ReanimatedSwipeable>
    </View>
  );
}

/**
 * What a swipe reveals. Drawn only while the row is moving (opacity follows
 * the swipe), so a resting row has nothing under it for screen checks or
 * screen readers to find; the row's own actions say the same.
 */
function Panel({ kind, progress }: { kind: 'reviewed' | 'skip'; progress: SharedValue<number> }) {
  const shown = useAnimatedStyle(() => ({ opacity: Math.min(1, progress.get() * 4) }));
  return (
    <Animated.View
      style={[styles.panel(kind), shown]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {kind === 'reviewed' ? (
        <>
          <Icon name="check" size="md" tone="income" />
          <Text variant="label" tone="income">
            Reviewed
          </Text>
        </>
      ) : (
        <>
          <Icon name="chevron-right" size="md" tone="muted" />
          <Text variant="label" tone="muted">
            Skip
          </Text>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create((theme) => ({
  content: { backgroundColor: theme.colors.surface },
  // A fixed width: the row measures it to decide how far a swipe has to go before it counts.
  panel: (kind: 'reviewed' | 'skip') => ({
    width: theme.size.avatarLg * 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.xs,
    backgroundColor: kind === 'reviewed' ? theme.colors.incomeMuted : theme.colors.surfaceSunken,
  }),
}));
