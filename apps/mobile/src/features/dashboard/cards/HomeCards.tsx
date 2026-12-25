import { router, type Href } from 'expo-router';
import { memo, type ReactNode } from 'react';
import {
  daysBetween,
  formatComingDate,
  formatShortDate,
  type Category,
  type ColorSlot,
  type LocalDate,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { LineChart } from '../../../design/components/charts/Charts';
import { ProgressBar } from '../../../design/components/Controls';
import { IconBadge } from '../../../design/components/Decor';
import type { IconName } from '../../../design/components/Icon';
import { HStack, VStack } from '../../../design/components/Layout';
import { ListRow } from '../../../design/components/ListRow';
import { MoneyText } from '../../../design/components/MoneyText';
import { Section } from '../../../design/components/Section';
import { Text } from '../../../design/components/Text';
import { Tile, TileStrip } from '../../../design/components/TileStrip';
import type { Lookups } from '../../../data/selectors';
import { isOver, usedShare } from '../../budgets/BudgetLineRow';
import { Amount } from '../../currency/Amount';
import { DebtAmount } from '../../debts/DebtAmount';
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

/** One thing that falls due: a bill, a payday, or a card or loan to pay. */
interface Coming {
  key: string;
  date: LocalDate;
  name: string;
  look: { icon: IconName; color: ColorSlot };
  amount: (align?: 'left') => ReactNode;
  path: Href;
}

/**
 * The next two weeks of bills, paydays and card payments. A strip to flick
 * through on a phone, plain rows in the side column of a wide screen.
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
  const { upcoming, upcomingTotal, debts, currency, today } = home;
  if (upcoming.length + debts.length === 0) return null;
  const look = (categoryId: string | null) => {
    const c = categoryId ? categories.get(categoryId) : undefined;
    return { icon: c?.icon ?? ('repeat' as const), color: c?.color ?? ('c1' as const) };
  };
  const open = () => router.navigate('/recurring');
  const list: Coming[] = [
    ...debts.map((d) => ({
      key: `debt-${d.account.id}`,
      date: d.due.date,
      name: d.account.name,
      look: { icon: 'credit-card', color: 'c6' } as const,
      amount: (align?: 'left') => <DebtAmount debt={d} align={align} />,
      path: `/accounts/${d.account.id}` as const,
    })),
    ...upcoming.map(({ item, date, mine }) => ({
      key: `${item.id}-${date}`,
      date,
      name: item.name,
      look: look(item.categoryId),
      amount: (align?: 'left') => <BillAmount item={item} mine={mine} align={align} />,
      path: `/recurring/${item.id}` as const,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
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
          {debts.length > 0 ? ' of bills in 14 days' : ' in 14 days'}
        </Text>
      }
      onPressTitle={open}
    >
      {wide ? (
        list
          .slice(0, 5)
          .map(({ key, date, name, look: badge, amount, path }) => (
            <ListRow
              key={key}
              title={name}
              subtitle={dueLabel(date, today)}
              leading={<IconBadge {...badge} size="sm" />}
              trailing={amount()}
              onPress={() => router.navigate(path)}
              testID={`coming-${key}`}
            />
          ))
      ) : (
        <TileStrip>
          {list.slice(0, 10).map(({ key, date, name, look: badge, amount, path }) => (
            <Tile
              key={key}
              onPress={() => router.navigate(path)}
              accessibilityLabel={`${name}, ${dueLabel(date, today)}`}
              testID={`coming-${key}`}
            >
              <HStack gap="sm">
                <IconBadge {...badge} size="sm" />
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {dueLabel(date, today)}
                </Text>
              </HStack>
              <Text variant="label" numberOfLines={1}>
                {name}
              </Text>
              {amount('left')}
            </Tile>
          ))}
        </TileStrip>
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

const styles = StyleSheet.create(() => ({
  shrink: { flexShrink: 1 },
}));
