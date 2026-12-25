import type { Transaction } from '@manaclaude/shared';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';
import { Section } from '../../../design/components/Section';
import { haptic } from '../../../design/haptics';
import type { Lookups } from '../../../data/selectors';
import { goTo } from '../../../navigation/navigate';
import { answerAsk } from '../../sharing/actions';
import { setReviewed } from '../../transactions/actions';
import type { ReviewItem } from '../../transactions/reviewQueue';
import { ReviewRow } from '../../transactions/ReviewRow';

const SHOWN = 3;

/**
 * The review queue on Home: the least certain three, each one tap from done.
 * The next one slides up as soon as one is checked. Tapping the row opens it
 * to change the category.
 */
export function ReviewInbox({
  queue,
  lookups,
  onOpen,
}: {
  queue: readonly ReviewItem[];
  lookups: Lookups;
  onOpen: (t: Transaction) => void;
}) {
  if (queue.length === 0) return null;
  return (
    <Section
      title={`${queue.length} ${queue.length === 1 ? 'transaction' : 'transactions'} to review`}
      action="Review all"
      onAction={() => goTo('/transactions/review')}
      actionTestID="home-review-all"
      testID="home-review"
    >
      {queue.slice(0, SHOWN).map((item) => (
        <Animated.View key={item.txn.id} layout={LinearTransition} exiting={FadeOut}>
          <ReviewRow
            item={item}
            lookups={lookups}
            onOpen={onOpen}
            onCheck={() => {
              haptic('confirm');
              setReviewed(item.txn.id, true);
            }}
            onAnswer={() => {
              haptic('confirm');
              if (item.ask) answerAsk(item.txn.id, item.ask);
            }}
            testID={`home-review-${item.txn.id}`}
          />
        </Animated.View>
      ))}
    </Section>
  );
}
