import { useMemo, useState } from 'react';
import { View } from 'react-native';
import type { AskAbout, Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { ListInset } from '../../design/components/Layout';
import { List } from '../../design/components/List';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import { settingsPath } from '../../navigation/settingsPages';
import { CurrencyChip } from '../currency/CurrencyChip';
import { markAllReviewed, setReviewed } from './actions';
import { answerReview } from './answerReview';
import { FILED_PATH } from './filters';
import { buildReviewQueue, reviewGroups, type ReviewItem } from './reviewQueue';
import { skipReview, useSkippedReviews } from './reviewSkips';
import { SwipeableReviewRow } from './SwipeableReviewRow';
import { TransactionDetailSheet } from './TransactionDetailSheet';

const NOTHING_LEFT: Record<AskAbout, string> = {
  unclear: 'Nothing needs a look. The app files what it is sure of by itself.',
  everything: "Nothing left to review. New transactions show up here with the AI's confidence.",
  nothing: 'You chose so in Settings, under "What to ask me about".',
};

/**
 * The review queue list: lowest AI confidence first, the check or a swipe
 * right marks reviewed, a swipe left skips. Used inside the Transactions screen and on
 * its own at /transactions/review.
 */
export function ReviewQueueList() {
  const data = useFinance();
  const lookups = useLookups();
  const skipped = useSkippedReviews();
  const { askAbout = 'unclear' } = useSettings();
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
        title={askAbout === 'nothing' ? 'Nothing is asked' : 'All caught up'}
        message={NOTHING_LEFT[askAbout]}
        {...(askAbout === 'everything'
          ? {}
          : { actionLabel: 'What the app filed by itself', onAction: () => goTo(FILED_PATH) })}
        actionTestID="review-filed"
      />
    );
  }

  return (
    <View style={styles.fill}>
      {groups.length > 0 ? (
        <ChipRow
          inset="none"
          accessibilityLabel="Show one merchant's transactions"
          testID="review-groups"
        >
          <Chip
            label={`Everything · ${queue.length}`}
            selected={active === null}
            onPress={() => setGroup(null)}
            testID="review-group-all"
          />
          {groups.map((g) => (
            <Chip
              key={g.title}
              label={`${g.title} · ${g.count}`}
              selected={active === g.title}
              onPress={() => setGroup(active === g.title ? null : g.title)}
              accessibilityLabel={`Show only ${g.title}, ${g.count} transactions`}
              testID={`review-group-${g.title}`}
            />
          ))}
        </ChipRow>
      ) : null}
      <ListInset>
        <List<ReviewItem>
          data={shown}
          keyExtractor={(i) => i.txn.id}
          contentContainerStyle={styles.listContent}
          testID="review-queue"
          ListHeaderComponent={
            <View style={styles.intro}>
              <Text variant="label" tone="muted" style={styles.hint}>
                Questions first. Swipe right when it is right as it is, left to skip.
                {skippedCount > 0 ? ` ${skippedCount} skipped, shown last.` : ''}
              </Text>
              <MarkAllReviewed key={active ?? ''} ids={shown.map((i) => i.txn.id)} from={active} />
              <Button
                label="What to ask me about"
                icon="settings"
                variant="ghost"
                size="sm"
                onPress={() => goTo(settingsPath('review'))}
                testID="review-settings"
              />
            </View>
          }
          renderItem={({ item }) => (
            <SwipeableReviewRow
              item={item}
              lookups={lookups}
              onReviewed={(i) => setReviewed(i.txn.id, true)}
              onSkip={(i) => skipReview(i.txn.id)}
              onOpen={(i) => setOpen(i.txn)}
              onAnswer={(i, choice) => answerReview(i.txn.id, i.ask, choice)}
            />
          )}
        />
      </ListInset>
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
      back="/transactions"
      backLabel="Back to transactions"
      actions={<CurrencyChip />}
      scroll={false}
      width="narrow"
      quiet
      testID="screen-review"
    >
      <ReviewQueueList />
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  // The list keeps a readable width beside the wide screen's filters.
  fill: { flex: 1, width: '100%', maxWidth: theme.size.readableWidth },
  intro: {
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
    gap: theme.space.sm,
  },
  hint: { flexShrink: 1 },
  markAll: { alignItems: 'flex-start', gap: theme.space.xs },
  markAllButtons: { flexDirection: 'row', gap: theme.space.sm },
  listContent: { paddingBottom: rt.insets.bottom + theme.size.tabBarHeight + theme.space.xxxl },
}));
