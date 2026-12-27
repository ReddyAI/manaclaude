import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  formatMonth,
  monthOf,
  type InvestmentActivity,
  type MinorUnits,
  type YearMonth,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { ListInset } from '../../design/components/Layout';
import { List } from '../../design/components/List';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { ActivityRow } from './ActivityRow';
import { ACTIVITY_KINDS, KIND_LABEL, kindOf, type ActivityKind } from './activityText';

interface MonthItem {
  type: 'month';
  key: string;
  month: YearMonth;
  total: MinorUnits | null;
}
type Item = MonthItem | { type: 'row'; key: string; activity: InvestmentActivity };

/** /networth/investments/activity: every buy, sale, dividend and other movement, month by month. */
export function InvestmentActivityScreen() {
  const data = useFinance();
  const { convert, reportCurrency } = useMoneyDisplay();
  const [kind, setKind] = useState<ActivityKind | null>(null);

  const kinds = useMemo(
    () => new Set(data.activities.map((a) => kindOf(a.type))),
    [data.activities],
  );
  const items = useMemo(() => {
    const out: Item[] = [];
    let head: MonthItem | undefined;
    const list = data.activities
      .filter((a) => kind === null || kindOf(a.type) === kind)
      .sort((a, b) => b.date.localeCompare(a.date));
    for (const activity of list) {
      const month = monthOf(activity.date);
      if (head?.month !== month) {
        // Money in and out of different kinds adds up to nothing you would want to know.
        head = {
          type: 'month',
          key: month,
          month,
          total: kind === null || kind === 'other' ? null : 0,
        };
        out.push(head);
      }
      if (head.total !== null)
        head.total += Math.abs(
          convert(activity.amount, activity.currency, reportCurrency, activity.date) ?? 0,
        );
      out.push({ type: 'row', key: activity.id, activity });
    }
    return out;
  }, [data.activities, kind, convert, reportCurrency]);

  const symbols = useMemo(
    () => new Map(data.securities.map((s) => [s.id, s.symbol])),
    [data.securities],
  );
  const accounts = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a.name])),
    [data.accounts],
  );
  /** The position a trade belongs to, where some of it is still held. */
  const held = useMemo(
    () => new Map(data.holdings.map((h) => [`${h.accountId}|${h.securityId}`, h.id])),
    [data.holdings],
  );
  const pick = (next: ActivityKind | null) => {
    haptic('selection');
    setKind(next);
  };

  return (
    <Screen
      title="Trades and dividends"
      back="/networth/investments"
      backLabel="Back to investments"
      actions={<CurrencyChip />}
      scroll={false}
      width="narrow"
      testID="screen-investment-activity"
    >
      <ListInset>
        <List
          data={items}
          keyExtractor={(i) => i.key}
          getItemType={(i) => i.type}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            kinds.size > 1 ? (
              <View style={styles.filters}>
                <ChipRow inset="none" accessibilityLabel="Show only">
                  <Chip label="All" selected={kind === null} onPress={() => pick(null)} />
                  {ACTIVITY_KINDS.filter((k) => kinds.has(k)).map((k) => (
                    <Chip
                      key={k}
                      label={KIND_LABEL[k]}
                      selected={kind === k}
                      onPress={() => pick(k)}
                    />
                  ))}
                </ChipRow>
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="coins"
              title="Nothing yet"
              message="Trades come with a linked brokerage. For an older history, open the account and import its past trades."
              testID="activity-empty"
            />
          }
          renderItem={({ item }) => {
            if (item.type === 'month')
              return (
                <View style={styles.month}>
                  <Text variant="label" tone="muted" style={styles.name}>
                    {formatMonth(item.month)}
                  </Text>
                  {item.total === null ? null : (
                    <MoneyText
                      amount={item.total}
                      currency={reportCurrency}
                      size="small"
                      tone="muted"
                    />
                  )}
                </View>
              );
            const a = item.activity;
            const holding = a.securityId ? held.get(`${a.accountId}|${a.securityId}`) : undefined;
            return (
              <ActivityRow
                activity={a}
                symbol={a.securityId ? symbols.get(a.securityId) : undefined}
                accountName={accounts.get(a.accountId)}
                onPress={holding ? () => goTo(`/networth/investments/${holding}`) : undefined}
              />
            );
          }}
        />
      </ListInset>
    </Screen>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  content: { paddingBottom: rt.insets.bottom + theme.size.tabBarHeight + theme.space.xl },
  filters: { paddingTop: theme.space.md },
  month: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.lg,
    paddingBottom: theme.space.xs,
  },
  name: { flex: 1 },
}));
