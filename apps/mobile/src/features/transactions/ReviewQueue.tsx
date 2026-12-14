import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Chip } from '../../design/components/Controls';
import { Banner, EmptyState } from '../../design/components/Decor';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { CurrencyChip } from '../currency/CurrencyChip';
import { CashQuickAddButton } from './CashQuickAdd';
import { markAllReviewed, setReviewed } from './actions';
import { buildReviewQueue, reviewGroups, type ReviewItem } from './reviewQueue';
import { skipReview, useSkippedReviews } from './reviewSkips';
import { SwipeableReviewRow } from './SwipeableReviewRow';
import { TransactionDetailSheet } from './TransactionDetailSheet';

/**
 * The review queue list: lowest AI confidence first, swipe right to mark
 * reviewed, swipe left to skip. Used inside the Transactions screen and on
 * its own at /transactions/review.
 */
export function ReviewQueueList() {
  const data = useFinance();
  const lookups = useLookups();
  const skipped = useSkippedReviews();
  const [open, setOpen] = useState<Transaction | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const queue = useMemo(
    () => buildReviewQueue(data.transactions, lookups, skipped),
    [data.transactions, lookups, skipped],
  );
  const skippedCount = queue.filter((i) => i.skipped).length;
  const groups = useMemo(() => reviewGroups(queue), [queue]);
  // A group whose last transaction was reviewed falls back to the whole queue.
  const active = group !== null && queue.some((i) => i.title === group) ? group : null;
  const shown = useMemo(
    () => (active === null ? queue : queue.filter((i) => i.title === active)),
    [queue, active],
  );

  if (queue.length === 0) {
    return (
      <EmptyState
        icon="check"
        title="All caught up"
        message="Nothing left to review. New transactions show up here with the AI's confidence."
      />
    );
  }

  return (
    <View style={styles.fill}>
      <View style={styles.intro}>
        <Banner icon="sparkles">
          <Text variant="caption" tone="muted">
            Least certain first. Swipe right to mark reviewed, left to skip.
            {skippedCount > 0 ? ` ${skippedCount} skipped, shown last.` : ''}
          </Text>
        </Banner>
        {groups.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.groups}
            testID="review-groups"
          >
            <Chip
              label={`All ${queue.length}`}
              selected={active === null}
              onPress={() => setGroup(null)}
              testID="review-group-all"
            />
            {groups.map((g) => (
              <Chip
                key={g.title}
                label={`${g.title} ${g.count}`}
                selected={active === g.title}
                onPress={() => setGroup(active === g.title ? null : g.title)}
                accessibilityLabel={`Show only ${g.title}, ${g.count} transactions`}
                testID={`review-group-${g.title}`}
              />
            ))}
          </ScrollView>
        ) : null}
        <MarkAllReviewed key={active ?? ''} ids={shown.map((i) => i.txn.id)} from={active} />
      </View>
      <FlashList<ReviewItem>
        data={shown}
        keyExtractor={(i) => i.txn.id}
        contentContainerStyle={styles.listContent}
        testID="review-queue"
        renderItem={({ item }) => (
          <SwipeableReviewRow
            item={item}
            lookups={lookups}
            onReviewed={(i) => setReviewed(i.txn.id, true)}
            onSkip={(i) => skipReview(i.txn.id)}
            onOpen={(i) => setOpen(i.txn)}
          />
        )}
      />
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
    </View>
  );
}

const countText = (n: number) => (n === 1 ? '1 transaction' : `${n} transactions`);

/**
 * "Mark all reviewed", with a second tap to confirm. The first tap fixes the
 * list, so the confirm marks exactly the transactions it counted, even if new
 * ones arrive in between.
 */
function MarkAllReviewed({ ids, from }: { ids: readonly string[]; from: string | null }) {
  const [pending, setPending] = useState<readonly string[] | null>(null);
  const [saving, setSaving] = useState(false);

  if (pending) {
    return (
      <View style={styles.markAll}>
        <Text variant="caption" tone="muted">
          Mark {countText(pending.length)}
          {from === null ? '' : ` from ${from}`} reviewed? They leave the queue.
        </Text>
        <View style={styles.markAllButtons}>
          <Button
            label="Cancel"
            variant="ghost"
            size="sm"
            disabled={saving}
            onPress={() => setPending(null)}
            testID="review-mark-all-cancel"
          />
          <Button
            label={`Mark ${pending.length} reviewed`}
            icon="check"
            size="sm"
            loading={saving}
            onPress={() => {
              haptic('confirm');
              setSaving(true);
              void markAllReviewed(pending).finally(() => {
                setSaving(false);
                setPending(null);
              });
            }}
            testID="review-mark-all-confirm"
          />
        </View>
      </View>
    );
  }
  return (
    <View style={styles.markAll}>
      <Button
        label={
          ids.length === 1
            ? 'Mark it reviewed'
            : from === null
              ? `Mark all ${ids.length} reviewed`
              : `Mark these ${ids.length} reviewed`
        }
        icon="check"
        variant="secondary"
        size="sm"
        onPress={() => setPending(ids)}
        testID="review-mark-all"
      />
    </View>
  );
}

/** Stand-alone review screen (route /transactions/review). */
export function ReviewQueueScreen() {
  return (
    <Screen
      title="Review"
      subtitle="Lowest confidence first"
      actions={
        <>
          <IconButton
            icon="chevron-left"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/transactions'))}
            accessibilityLabel="Back to transactions"
          />
          <CurrencyChip />
        </>
      }
      scroll={false}
      overlay={<CashQuickAddButton />}
      testID="screen-review"
    >
      <ReviewQueueList />
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  fill: { flex: 1 },
  intro: {
    paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl },
    paddingBottom: theme.space.sm,
    gap: theme.space.sm,
  },
  markAll: { alignItems: 'flex-start', gap: theme.space.xs },
  groups: { gap: theme.space.sm },
  markAllButtons: { flexDirection: 'row', gap: theme.space.sm },
  listContent: { paddingBottom: rt.insets.bottom + theme.size.tabBarHeight + theme.space.xxxl },
}));
