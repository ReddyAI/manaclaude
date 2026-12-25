import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { formatComingDate, type LocalDate } from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useBills } from '../../data/bills';
import { openDebts, useDebts } from '../../data/debts';
import { useLookups, useToday } from '../../data/selectors';
import { goTo } from '../../navigation/navigate';
import { DebtAmount } from '../debts/DebtAmount';
import { BillAmount } from '../sharing/BillAmount';
import { useBillParts } from '../sharing/useBillParts';
import { calendarDays, type CalendarDay } from './calendarDays';
import { Press } from '../../design/components/Press';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DOTS = 3;

/**
 * The next few weeks at a glance: a dot per bill or payday, and what falls on
 * the chosen day underneath. It starts on the next day that has something.
 */
export function DueCalendar({
  weeks,
  onOpen,
}: {
  weeks: number;
  onOpen: (recurringId: string) => void;
}) {
  const { items, charges } = useBills();
  const lookups = useLookups();
  const today = useToday();
  const parts = useBillParts();
  const { theme } = useUnistyles();
  const debts = useDebts();
  const days = useMemo(
    () => calendarDays(items, charges, today, weeks, openDebts(debts, today, weeks * 7)),
    [items, charges, today, weeks, debts],
  );
  const [picked, setPicked] = useState<LocalDate | null>(null);
  const next = days.find((d) => d.date >= today && d.entries.length > 0)?.date ?? today;
  const chosen = days.find((d) => d.date === (picked ?? next));

  const cell = (d: CalendarDay) => {
    const isChosen = d.date === chosen?.date;
    return (
      <Press
        key={d.date}
        onPress={() => {
          haptic('selection');
          setPicked(d.date);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: isChosen }}
        accessibilityLabel={`${d.date === today ? 'Today' : formatComingDate(d.date, today)}, ${
          d.entries.length === 0 ? 'nothing due' : `${d.entries.length} due`
        }`}
        style={styles.cell}
        testID={`due-day-${d.date}`}
      >
        <View style={styles.day(isChosen, d.date === today)}>
          <Text
            variant="label"
            numeric
            tone={isChosen ? 'onAccent' : d.date < today ? 'faint' : 'default'}
          >
            {String(Number(d.date.slice(8, 10)))}
          </Text>
        </View>
        <View style={styles.dots}>
          {d.entries.slice(0, DOTS).map((e) => (
            <View
              key={e.key}
              style={styles.dot(e.amount > 0 ? theme.colors.income : theme.colors.spending, e.paid)}
            />
          ))}
        </View>
      </Press>
    );
  };

  return (
    <Section title="Next up" testID="due-calendar">
      <View style={styles.grid}>
        <View style={styles.week}>
          {WEEKDAYS.map((w, i) => (
            <View key={i} style={styles.cell}>
              <Text variant="caption" tone="muted">
                {w}
              </Text>
            </View>
          ))}
        </View>
        {Array.from({ length: weeks }, (_, w) => (
          <View key={w} style={styles.week}>
            {days.slice(w * 7, w * 7 + 7).map(cell)}
          </View>
        ))}
      </View>
      {chosen ? (
        <View style={styles.list}>
          <Text variant="label" tone="muted" style={styles.listTitle}>
            {chosen.date === today ? 'Today' : formatComingDate(chosen.date, today)}
            {chosen.entries.length === 0 ? ': nothing due' : ''}
          </Text>
          {chosen.entries.map((e) => {
            const { item, debt } = e.of;
            if (debt)
              return (
                <ListRow
                  key={e.key}
                  title={debt.account.name}
                  subtitle={
                    chosen.date < today
                      ? 'No payment yet'
                      : debt.account.type === 'credit_card'
                        ? 'Card payment'
                        : 'Loan payment'
                  }
                  leading={<IconBadge icon="credit-card" color="c6" size="sm" />}
                  trailing={<DebtAmount debt={debt} />}
                  onPress={() => goTo(`/accounts/${debt.account.id}`)}
                  testID={`due-${e.key}`}
                />
              );
            const c = item.categoryId ? lookups.categoriesById.get(item.categoryId) : undefined;
            return (
              <ListRow
                key={e.key}
                title={item.name}
                subtitle={
                  e.paid
                    ? e.amount > 0
                      ? 'Arrived'
                      : 'Paid'
                    : chosen.date < today
                      ? 'Not yet'
                      : undefined
                }
                leading={
                  <IconBadge icon={c?.icon ?? 'repeat'} color={c?.color ?? 'c1'} size="sm" />
                }
                trailing={
                  <BillAmount
                    item={item}
                    amount={e.amount}
                    mine={e.paid ? undefined : parts.get(item.id)}
                  />
                }
                onPress={() => onOpen(item.id)}
              />
            );
          })}
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  grid: { paddingHorizontal: theme.space.sm },
  week: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', paddingVertical: theme.space.xxs, gap: theme.space.xxs },
  day: (chosen: boolean, today: boolean) => ({
    width: theme.size.avatarMd,
    height: theme.size.avatarMd,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: chosen ? theme.colors.accent : 'transparent',
    borderWidth: today && !chosen ? theme.size.borderWidth : 0,
    borderColor: theme.colors.accent,
  }),
  dots: { flexDirection: 'row', gap: theme.space.xxs, height: theme.space.xs },
  dot: (color: string, paid: boolean) => ({
    width: theme.space.xs,
    height: theme.space.xs,
    borderRadius: theme.radius.pill,
    backgroundColor: color,
    opacity: paid ? 0.45 : 1,
  }),
  list: { paddingTop: theme.space.sm },
  listTitle: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.xs },
}));
