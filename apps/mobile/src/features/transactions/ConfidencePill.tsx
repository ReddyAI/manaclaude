import { Text } from '../../design/components/Text';
import { confidenceLabel, LOW_CONFIDENCE, type ReviewItem } from './reviewQueue';

/**
 * The AI's confidence in a transaction's category, as one quiet word under the
 * amount. Amber below 60%, red when there is no category, so only the ones
 * worth checking stand out.
 */
export function ConfidencePill({ item }: { item: ReviewItem }) {
  // Money on someone's account needs none, and a shared purchase has it on your part.
  const noCategory =
    !item.transfer && !item.neutral && !(item.part ? item.part.categoryId : item.txn.categoryId);
  const low = item.confidence < LOW_CONFIDENCE;
  return (
    <Text
      variant="caption"
      tone={noCategory ? 'danger' : low ? 'pending' : 'muted'}
      numeric
      numberOfLines={1}
    >
      {confidenceLabel(item)}
    </Text>
  );
}
