import { useCallback, useLayoutEffect, useRef } from 'react';
import type { CreditAnswer } from '@manaclaude/shared';
import { View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon } from '../../design/components/Icon';
import { Unread } from '../../design/components/Private';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import type { Lookups } from '../../data/selectors';
import type { ReviewItem } from './reviewQueue';
import { ASK_LABEL, ReviewRow } from './ReviewRow';

export interface SwipeableReviewRowProps {
  item: ReviewItem;
  lookups: Lookups;
  /** Swipe right. */
  onReviewed: (item: ReviewItem) => void;
  /** Swipe left. */
  onSkip: (item: ReviewItem) => void;
  onOpen: (item: ReviewItem) => void;
  /** An answer to the question under it: yes, or one of its choices. */
  onAnswer: (item: ReviewItem, choice?: CreditAnswer) => void;
}

const HAPTIC = { reviewed: 'confirm', skip: 'tap', answer: 'confirm' } as const;

/** How long a skipped row stays folded before it opens again at the end of the list. */
const REOPEN_MS = 60;

/**
 * One row of the review queue. The check, or a swipe right, marks it reviewed;
 * a swipe left skips it (it moves to the end of the queue). Either way the row
 * folds away and the next one takes its place.
 */
export function SwipeableReviewRow({
  item,
  lookups,
  onReviewed,
  onSkip,
  onOpen,
  onAnswer,
}: SwipeableReviewRowProps) {
  const { theme } = useUnistyles();
  const swipeable = useRef<SwipeableMethods>(null);
  const reducedMotion = useReducedMotion();
  const height = useSharedValue(0);
  /** 1 at rest, 0 folded away. */
  const shown = useSharedValue(1);

  const reopen = useCallback(() => {
    shown.set(1);
    swipeable.current?.reset();
  }, [shown]);
  // The list hands a used row to another transaction, which must not start folded or half swiped.
  useLayoutEffect(reopen, [item.txn.id, reopen]);

  const decide = (kind: 'reviewed' | 'skip' | 'answer', choice?: CreditAnswer) => {
    haptic(HAPTIC[kind]);
    const save = () =>
      kind === 'reviewed'
        ? onReviewed(item)
        : kind === 'skip'
          ? onSkip(item)
          : onAnswer(item, choice);
    if (reducedMotion) {
      save();
      reopen();
      return;
    }
    shown.set(withTiming(0, { duration: theme.motion.fast }));
    // A timer, so the decision is saved even when the screen closes half way.
    setTimeout(() => {
      save();
      setTimeout(reopen, REOPEN_MS);
    }, theme.motion.fast);
  };

  const fold = useAnimatedStyle(() => ({
    opacity: shown.get(),
    height: shown.get() === 1 || height.get() === 0 ? 'auto' : height.get() * shown.get(),
  }));

  return (
    <Animated.View
      style={[styles.fold, fold]}
      accessible
      accessibilityLabel={`${item.title}, ${item.subtitle}. ${item.ask ? `${item.ask.text} ` : ''}${item.skipped ? 'Skipped. ' : ''}Swipe right to mark reviewed, left to skip.`}
      accessibilityActions={[
        ...(!item.ask
          ? []
          : item.ask.kind === 'money_back'
            ? item.ask.choices.map((c) => ({ name: `answer-${c.key}`, label: c.label }))
            : [{ name: 'answer', label: ASK_LABEL[item.ask.kind] }]),
        { name: 'reviewed', label: 'Mark reviewed' },
        { name: 'skip', label: 'Skip' },
        { name: 'activate', label: 'Open details' },
      ]}
      onAccessibilityAction={(e) => {
        const action = e.nativeEvent.actionName;
        if (action === 'reviewed') decide('reviewed');
        else if (action === 'skip') decide('skip');
        else if (action === 'answer') decide('answer');
        else if (action.startsWith('answer-') && item.ask?.kind === 'money_back')
          decide('answer', item.ask.choices.find((c) => `answer-${c.key}` === action)?.answer);
        else onOpen(item);
      }}
    >
      <View onLayout={(e) => height.set(e.nativeEvent.layout.height)}>
        <ReanimatedSwipeable
          ref={swipeable}
          testID={`swipe-${item.txn.id}`}
          friction={1}
          overshootLeft={false}
          overshootRight={false}
          // Swiping right slides the content right and reveals the left panel.
          onSwipeableOpen={(direction) =>
            decide(direction === SwipeDirection.RIGHT ? 'reviewed' : 'skip')
          }
          renderLeftActions={(progress) => <Panel kind="reviewed" progress={progress} />}
          renderRightActions={(progress) => <Panel kind="skip" progress={progress} />}
        >
          <View style={styles.content}>
            <ReviewRow
              item={item}
              lookups={lookups}
              onOpen={() => onOpen(item)}
              onCheck={() => decide('reviewed')}
              onAnswer={(choice) => decide('answer', choice)}
              testID={`review-check-${item.txn.id}`}
            />
          </View>
        </ReanimatedSwipeable>
      </View>
    </Animated.View>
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
      <Unread style={styles.what}>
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
      </Unread>
    </Animated.View>
  );
}

const styles = StyleSheet.create((theme) => ({
  fold: { overflow: 'hidden' },
  // The page's own colour, so the row covers the panels until it moves.
  content: { backgroundColor: theme.colors.canvas },
  // A fixed width: the row measures it to decide how far a swipe has to go before it counts.
  panel: (kind: 'reviewed' | 'skip') => ({
    width: theme.size.avatarLg * 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: kind === 'reviewed' ? theme.colors.incomeMuted : theme.colors.surfaceSunken,
  }),
  what: { alignItems: 'center', gap: theme.space.xs },
}));
