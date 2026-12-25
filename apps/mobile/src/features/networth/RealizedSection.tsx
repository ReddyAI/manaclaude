import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  dividendsByYear,
  formatShortDate,
  resultsFromActivities,
  summarizeRealized,
  type Id,
  type Security,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { ChipRow } from '../../design/components/ChipRow';
import { Badge, Chip } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { DualAmount } from '../currency/Amount';
import { skippedItemsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { qty } from './assetClass';

/** Sales listed before "See all". */
const SHOWN = 5;

/** Each named holding once, with what it is in. */
const once = (list: { name: string; currency: string }[]) => [
  ...new Map(list.map((x) => [`${x.name}|${x.currency}`, x])).values(),
];

function useActivity() {
  const data = useFinance();
  const activity = useMemo(() => resultsFromActivities(data.activities), [data.activities]);
  const securities = useMemo(
    () => new Map<Id, Security>(data.securities.map((s) => [s.id, s])),
    [data.securities],
  );
  return { activity, securities };
}

/** Gains taken by selling, first in first out, for one year or all of them. */
export function RealizedSection() {
  const { activity, securities } = useActivity();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const [year, setYear] = useState<number | 'all'>('all');
  const [all, setAll] = useState(false);

  const years = useMemo(
    () =>
      [...new Set(activity.realized.map((r) => Number(r.soldOn.slice(0, 4))))].sort(
        (a, b) => b - a,
      ),
    [activity.realized],
  );
  const { rows, totals, noRate } = useMemo(() => {
    const inYear = activity.realized.filter(
      (r) => year === 'all' || Number(r.soldOn.slice(0, 4)) === year,
    );
    const skipped = inYear
      .filter((r) => display.convert(r.gain, r.currency, currency, r.soldOn) === null)
      .map((r) => ({
        name: securities.get(r.securityId)?.symbol ?? r.securityId,
        currency: r.currency,
      }));
    return {
      rows: inYear,
      totals: display.dual((cur) =>
        summarizeRealized(activity.realized, {
          year: year === 'all' ? undefined : year,
          // Realized gains convert at the rate on the day of the sale.
          convert: (amount, g) => display.convert(amount, g.currency, cur, g.soldOn) ?? 0,
        }),
      ),
      noRate: skippedItemsText(once(skipped), currency, 'holdings'),
    };
  }, [activity.realized, securities, year, display, currency]);

  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <Section
      title="Realized gains"
      trailing={
        <DualAmount
          {...pickDual(display, totals, (t) => t.gain)}
          colorize="signed"
          format={{ cents: 'never', sign: 'always' }}
          testID="realized-total"
        />
      }
      foot={
        <VStack gap="xs">
          {rows.length > SHOWN ? (
            <Text
              variant="label"
              tone="accent"
              accessibilityRole="button"
              onPress={() => setAll((v) => !v)}
              testID="realized-all"
            >
              {all ? 'Show fewer' : `See all ${rows.length}`}
            </Text>
          ) : null}
          {noRate ? (
            <Text variant="caption" tone="muted" testID="invest-realized-no-rate">
              {`Realized gains: ${noRate}`}
            </Text>
          ) : null}
          <Text variant="caption" tone="muted">
            First in, first out, at the exchange rate on the day of each sale.
          </Text>
        </VStack>
      }
    >
      {rows.length === 0 ? (
        <EmptyState icon="coins" title="No sales yet" message="Gains show up after you sell." />
      ) : (
        <>
          <View style={styles.controls}>
            {years.length > 1 ? (
              <ChipRow inset="card" accessibilityLabel="Year sold">
                <Chip label="All years" selected={year === 'all'} onPress={() => setYear('all')} />
                {years.map((y) => (
                  <Chip
                    key={y}
                    label={String(y)}
                    selected={year === y}
                    onPress={() => setYear(y)}
                  />
                ))}
              </ChipRow>
            ) : null}
            <Terms short={totals.main.shortTermGain} long={totals.main.longTermGain} />
          </View>
          {shown.map((r, i) => (
            <ListRow
              key={`${r.securityId}-${r.soldOn}-${r.acquiredOn}-${i}`}
              title={securities.get(r.securityId)?.symbol ?? r.securityId}
              subtitle={`${qty(r.quantity)} sold ${formatShortDate(r.soldOn, today)}, bought ${formatShortDate(r.acquiredOn, today)}`}
              trailing={
                <>
                  <MoneyText
                    amount={display.convert(r.gain, r.currency, currency, r.soldOn) ?? 0}
                    currency={currency}
                    colorize="signed"
                    format={{ cents: 'never', sign: 'always' }}
                  />
                  <Badge
                    label={r.term === 'long' ? 'Long term' : 'Short term'}
                    tone="neutral"
                    align="end"
                  />
                </>
              }
              testID={`realized-${i}`}
            />
          ))}
        </>
      )}
    </Section>
  );
}

/** The two halves a tax return asks for. */
function Terms({ short, long }: { short: number; long: number }) {
  const currency = useMoneyDisplay().reportCurrency;
  return (
    <HStack gap="lg" wrap>
      {(
        [
          ['Short term', short],
          ['Long term', long],
        ] as const
      ).map(([label, amount]) => (
        <HStack key={label} gap="xs">
          <Text variant="label" tone="muted">
            {label}
          </Text>
          <MoneyText
            amount={amount}
            currency={currency}
            size="small"
            colorize="signed"
            format={{ cents: 'never', sign: 'always' }}
          />
        </HStack>
      ))}
    </HStack>
  );
}

/** Dividends and interest per year. */
export function DividendsSection() {
  const { activity, securities } = useActivity();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const { years, noRate } = useMemo(() => {
    const skipped = activity.dividends
      .filter((d) => display.convert(d.amount, d.currency, currency, d.date) === null)
      .map((d) => ({
        name:
          (d.securityId ? securities.get(d.securityId)?.symbol : undefined) ??
          (d.type === 'interest' ? 'Interest' : 'Dividend'),
        currency: d.currency,
      }));
    return {
      years: display.dual((cur) =>
        dividendsByYear(
          activity.dividends,
          (d) => display.convert(d.amount, d.currency, cur, d.date) ?? 0,
        ),
      ),
      noRate: skippedItemsText(once(skipped), currency, 'holdings'),
    };
  }, [activity.dividends, securities, display, currency]);
  return (
    <Section
      title="Dividends"
      foot={
        noRate ? (
          <Text variant="caption" tone="muted" testID="invest-dividends-no-rate">
            {`Dividends: ${noRate}`}
          </Text>
        ) : undefined
      }
    >
      {years.main.length === 0 ? (
        <EmptyState icon="coins" title="No dividends yet" />
      ) : (
        years.main.map((d) => (
          <ListRow
            key={d.year}
            title={String(d.year)}
            subtitle={String(d.year) === today.slice(0, 4) ? 'So far this year' : undefined}
            trailing={
              <DualAmount
                {...pickDual(
                  display,
                  years,
                  (list) => list.find((x) => x.year === d.year)?.amount ?? 0,
                )}
                format={{ cents: 'never' }}
              />
            }
            testID={`dividends-${d.year}`}
          />
        ))
      )}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  controls: {
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.sm,
  },
}));
