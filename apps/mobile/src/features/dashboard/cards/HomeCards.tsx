import { router } from 'expo-router';
import { memo } from 'react';
import { ScrollView } from 'react-native';
import {
  daysBetween,
  formatComingDate,
  formatShortDate,
  type Category,
  type LocalDate,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { LineChart } from '../../../design/components/charts/Charts';
import { ProgressBar } from '../../../design/components/Controls';
import { IconBadge } from '../../../design/components/Decor';
import { HStack, VStack } from '../../../design/components/Layout';
import { ListRow } from '../../../design/components/ListRow';
import { MoneyText } from '../../../design/components/MoneyText';
import { PressableRow } from '../../../design/components/PressableRow';
import { Section } from '../../../design/components/Section';
import { Text } from '../../../design/components/Text';
import type { Lookups } from '../../../data/selectors';
import { isOver, usedShare } from '../../budgets/BudgetLineRow';
import { Amount } from '../../currency/Amount';
import { BillAmount } from '../../sharing/BillAmount';
import { describeTransaction } from '../../transactions/display';
import { TransactionRow } from '../../transactions/TransactionRow';
import type { HomeNumbers } from '../useHome';

type Categories = ReadonlyMap<string, Category>;

/** "Today", "Tomorrow", "In 5 days", then the date. */
export function dueLabel(date: LocalDate, today: LocalDate): string {
  const days = daysBetween(today, date);
  if (days < 0) return `Was due ${formatShortDate(date, today)}`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 7) return `In ${days} days`;
  return formatComingDate(date, today);
}

/**
 * The next two weeks of bills and paydays. A strip to flick through on a
 * phone, plain rows in the side column of a wide screen.
 */
export const UpcomingCard = memo(function UpcomingCard({
  home,
  categories,
  wide,
}: {
  home: HomeNumbers;
  categories: Categories;
  wide: boolean;
}) {
  const { upcoming, upcomingTotal, currency, today } = home;
  if (upcoming.length === 0) return null;
  const look = (categoryId: string | null) => {
    const c = categoryId ? categories.get(categoryId) : undefined;
    return { icon: c?.icon ?? ('repeat' as const), color: c?.color ?? ('c1' as const) };
  };
  const open = () => router.navigate('/recurring');
  return (
    <Section
      title="Coming up"
      trailing={
        <Text variant="label" tone="muted" numeric>
          <MoneyText
            amount={upcomingTotal}
            currency={currency}
            size="small"
            tone="muted"
            format={{ cents: 'never' }}
          />
          {' in 14 days'}
        </Text>
      }
      onPressTitle={open}
    >
      {wide ? (
        upcoming
          .slice(0, 5)
          .map(({ item, date, mine }) => (
            <ListRow
              key={`${item.id}-${date}`}
              title={item.name}
              subtitle={dueLabel(date, today)}
              leading={<IconBadge {...look(item.categoryId)} size="sm" />}
              trailing={<BillAmount item={item} mine={mine} />}
              onPress={() => router.navigate(`/recurring/${item.id}`)}
            />
          ))
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.strip}
        >
          {upcoming.slice(0, 10).map(({ item, date, mine }) => (
            <PressableRow
              key={`${item.id}-${date}`}
              onPress={() => router.navigate(`/recurring/${item.id}`)}
              pressHaptic="tap"
              accessibilityLabel={`${item.name}, ${dueLabel(date, today)}`}
              style={styles.tile}
            >
              <HStack gap="sm">
                <IconBadge {...look(item.categoryId)} size="sm" />
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {dueLabel(date, today)}
                </Text>
              </HStack>
              <Text variant="label" numberOfLines={1}>
                {item.name}
              </Text>
              <BillAmount item={item} mine={mine} align="left" />
            </PressableRow>
          ))}
        </ScrollView>
      )}
    </Section>
  );
});

/** The budgets closest to (or past) their limit, so Home shows only the ones worth a look. */
export const BudgetCard = memo(function BudgetCard({
  home,
  categories,
}: {
  home: HomeNumbers;
  categories: Categories;
}) {
  const { budget, currency, spending, daysLeft } = home;
  const marker = spending.dayOfMonth / spending.daysInMonth;
  const closest = budget.lines
    // Fixed bills are meant to reach 100%; they show up only when they go over.
    .filter((l) => l.spent > 0 && (l.flexType !== 'fixed' || l.available < 0))
    .sort((a, b) => usedShare(b) - usedShare(a))
    .slice(0, 4);
  return (
    <Section
      title="Budget"
      trailing={
        <Text variant="label" tone="muted" numeric>
          {daysLeft === 1 ? 'Last day' : `${daysLeft} days left`}
        </Text>
      }
      onPressTitle={() => router.navigate('/budgets')}
      padded
    >
      {closest.length === 0 ? (
        <Text variant="body" tone="muted">
          {budget.lines.length === 0
            ? 'No budgets for this month yet.'
            : 'Nothing spent from your budgets yet.'}
        </Text>
      ) : (
        <VStack gap="md">
          {closest.map((l) => {
            const c = categories.get(l.categoryId);
            return (
              <VStack key={l.categoryId} gap="xs">
                <HStack justify="space-between">
                  <Text variant="body" numberOfLines={1} style={styles.shrink}>
                    {c?.name ?? l.categoryId}
                  </Text>
                  <Text variant="label" tone={isOver(l.available) ? 'danger' : 'muted'} numeric>
                    <MoneyText
                      amount={Math.abs(l.available)}
                      currency={currency}
                      size="small"
                      tone={isOver(l.available) ? 'danger' : 'muted'}
                      format={{ cents: 'never' }}
                    />
                    {isOver(l.available) ? ' over' : ' left'}
                  </Text>
                </HStack>
                <ProgressBar
                  value={usedShare(l)}
                  marker={marker}
                  pace
                  accessibilityLabel={`${c?.name ?? 'Budget'} used`}
                />
              </VStack>
            );
          })}
        </VStack>
      )}
    </Section>
  );
});

export const NetWorthCard = memo(function NetWorthCard({ home }: { home: HomeNumbers }) {
  const { netWorth, netWorthChange, netWorthLeftOut, history, currency } = home;
  return (
    <Section title="Net worth" onPressTitle={() => router.navigate('/accounts')} padded>
      <VStack gap="xs">
        <Amount
          amount={netWorth.netWorth}
          currency={currency}
          size="large"
          align="left"
          format={{ cents: 'never' }}
          testID="net-worth"
        />
        <HStack gap="xs">
          <MoneyText
            amount={netWorthChange}
            currency={currency}
            size="small"
            colorize="signed"
            format={{ cents: 'never', sign: 'always' }}
          />
          <Text variant="caption" tone="muted">
            in 30 days
          </Text>
        </HStack>
        {netWorthLeftOut ? (
          <Text variant="caption" tone="muted" testID="net-worth-left-out">
            {netWorthLeftOut}
          </Text>
        ) : null}
        {history.length >= 2 ? (
          <LineChart
            values={history.map((p) => p.value)}
            role="netWorth"
            height="small"
            accessibilityLabel="Net worth over the last year"
          />
        ) : null}
      </VStack>
    </Section>
  );
});

export function RecentCard({
  recent,
  lookups,
  onOpen,
}: {
  recent: readonly Transaction[];
  lookups: Lookups;
  onOpen: (t: Transaction) => void;
}) {
  if (recent.length === 0) return null;
  return (
    <Section title="Recent" action="See all" onAction={() => router.navigate('/transactions')}>
      {recent.map((t) => (
        <TransactionRow
          key={t.id}
          row={describeTransaction(t, lookups)}
          lookups={lookups}
          onOpen={onOpen}
        />
      ))}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  strip: { gap: theme.space.sm, paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
  tile: {
    width: theme.size.touchTarget * 3,
    gap: theme.space.xs,
    padding: theme.space.md,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    backgroundColor: theme.colors.fill,
  },
  shrink: { flexShrink: 1 },
}));
