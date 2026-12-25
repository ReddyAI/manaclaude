import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  addDays,
  addMonths,
  decToNumber,
  formatMoney,
  formatShortDate,
  monthEnds,
  resultsFromActivities,
  toMajor,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Card } from '../../design/components/Card';
import { LineChart } from '../../design/components/charts/Charts';
import { Columns } from '../../design/components/Columns';
import { Badge, SegmentedControl } from '../../design/components/Controls';
import { Avatar, EmptyState } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { goBack, goTo } from '../../navigation/navigate';
import { ACCOUNT_COLOR } from '../accounts/accountTypes';
import { Amount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { DetailRow } from '../transactions/DetailRow';
import { ActivityRow } from './ActivityRow';
import { ASSET_CLASS, pct, price, qty } from './assetClass';
import { dayWords, useInvested, type Position } from './useInvested';

/** Rows listed before "Show all". */
const ROWS = 5;

/** /networth/investments/<id>: one position. Its price, what it made you, every lot and every trade. */
export function PositionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { positions } = useInvested();
  const position = positions.find((p) => p.h.id === id);
  if (!position)
    return (
      <Screen title="Position" back="/networth/investments" testID="screen-position">
        <Card>
          <EmptyState
            icon="chart-pie"
            title="You no longer hold this"
            message="It was sold or moved. Its trades are still under Investments."
            actionLabel="Back to Investments"
            onAction={() => goBack('/networth/investments')}
            testID="position-missing"
          />
        </Card>
      </Screen>
    );
  return (
    <PositionPage
      key={position.h.id}
      position={position}
      elsewhere={positions.filter(
        (p) => p.h.securityId === position.h.securityId && p.h.id !== position.h.id,
      )}
    />
  );
}

function PositionPage({
  position: { h, sec, summary, move },
  elsewhere,
}: {
  position: Position;
  elsewhere: readonly Position[];
}) {
  const data = useFinance();
  const today = useToday();
  const { present, reportCurrency } = useMoneyDisplay();
  const [allLots, setAllLots] = useState(false);
  const [allTrades, setAllTrades] = useState(false);
  const symbol = sec?.symbol ?? h.securityId;
  const account = data.accounts.find((a) => a.id === h.accountId);

  const { trades, realized, dividends } = useMemo(() => {
    const own = data.activities.filter(
      (a) => a.accountId === h.accountId && a.securityId === h.securityId,
    );
    const results = resultsFromActivities(own);
    return {
      trades: own.sort((a, b) => b.date.localeCompare(a.date)),
      realized: results.realized.reduce((s, r) => s + r.gain, 0),
      dividends: results.dividends.reduce((s, d) => s + d.amount, 0),
    };
  }, [data.activities, h.accountId, h.securityId]);

  const shown = present(0, h.currency);
  const say = (amount: MinorUnits, signed = false) => {
    const { main } = present(amount, h.currency);
    return formatMoney(main.amount, main.currency, {
      cents: 'never',
      sign: signed ? 'always' : 'negative',
    });
  };
  const tone = (amount: MinorUnits) =>
    amount > 0 ? 'income' : amount < 0 ? 'spending' : 'default';
  const units = decToNumber(h.quantity);
  const total = summary.unrealized + realized + dividends;
  const lots = allLots ? summary.lots : summary.lots.slice(0, ROWS);

  return (
    <Screen
      title={symbol}
      subtitle={sec?.name}
      back="/networth/investments"
      backLabel="Back to investments"
      actions={<CurrencyChip />}
      testID="screen-position"
    >
      <Hero
        label={[`${qty(h.quantity)} units`, account?.name].filter(Boolean).join(' in ')}
        caption={
          move ? (
            <HStack gap="xs" wrap>
              <MoneyText
                {...present(move.change, move.currency).main}
                size="small"
                colorize="signed"
                format={{ cents: 'never', sign: 'always' }}
                testID="position-day"
              />
              <Text variant="label" tone="muted" numeric>
                {`${pct(move.pct, 2)} ${dayWords(move.day, today)}`}
              </Text>
            </HStack>
          ) : undefined
        }
      >
        <Amount
          amount={h.marketValue}
          currency={h.currency}
          size="hero"
          align="left"
          format={{ cents: 'never' }}
          testID="position-value"
        />
      </Hero>
      {shown.unconverted ? (
        <Text variant="caption" tone="muted" testID="position-no-rate">
          {`Shown in ${h.currency}: there is no ${h.currency} to ${reportCurrency} exchange rate yet. Refresh rates in Settings, Exchange rates.`}
        </Text>
      ) : null}

      <Columns
        main={
          <>
            <PriceSection data={data} position={{ h, sec }} today={today} />
            <Section title="What it made you" testID="position-gain">
              {summary.costKnown ? (
                <>
                  <DetailRow label="Cost" value={say(summary.costBasis)} testID="position-cost" />
                  {units > 0 ? (
                    <DetailRow
                      label="Paid per unit"
                      value={price(toMajor(summary.costBasis, h.currency) / units, h.currency)}
                    />
                  ) : null}
                  <DetailRow
                    label="Not sold yet"
                    value={`${say(summary.unrealized, true)} (${pct(summary.unrealizedPct)})`}
                    tone={tone(summary.unrealized)}
                    testID="position-unrealized"
                  />
                  {summary.longTermUnrealized !== 0 && summary.shortTermUnrealized !== 0 ? (
                    <DetailRow
                      label="Of that, held over a year"
                      value={say(summary.longTermUnrealized, true)}
                      tone={tone(summary.longTermUnrealized)}
                    />
                  ) : null}
                </>
              ) : null}
              {realized !== 0 ? (
                <DetailRow
                  label="From sales"
                  value={say(realized, true)}
                  tone={tone(realized)}
                  testID="position-realized"
                />
              ) : null}
              {dividends !== 0 ? (
                <DetailRow
                  label="Dividends"
                  value={say(dividends, true)}
                  tone={tone(dividends)}
                  testID="position-dividends"
                />
              ) : null}
              {summary.costKnown && (realized !== 0 || dividends !== 0) ? (
                <DetailRow
                  label="All together"
                  value={say(total, true)}
                  tone={tone(total)}
                  testID="position-total"
                />
              ) : null}
              {summary.costKnown ? null : (
                <Text
                  variant="caption"
                  tone="muted"
                  style={styles.note}
                  testID="position-cost-unknown"
                >
                  {`What ${symbol} cost isn't known: this account doesn't share it. So there's no gain to show.`}
                </Text>
              )}
            </Section>
          </>
        }
        side={
          <>
            {summary.lots.length > 0 ? (
              <Section
                title="Lots"
                note={String(summary.lots.length)}
                action={
                  summary.lots.length > ROWS ? (allLots ? 'Show fewer' : 'Show all') : undefined
                }
                onAction={() => setAllLots((v) => !v)}
                foot={
                  summary.lotSource === 'broker'
                    ? 'Lots from the broker.'
                    : 'Lots derived from buys and sells, first in first out.'
                }
                testID="position-lots"
              >
                {lots.map(({ lot, perf }) => (
                  <ListRow
                    key={lot.id}
                    title={`${qty(lot.quantity)} bought ${formatShortDate(lot.acquiredOn, today)}`}
                    subtitle={`${say(lot.costBasis)} paid`}
                    trailing={
                      <VStack align="flex-end" gap="xxs">
                        <Text variant="amount" numeric tone={tone(perf.gain)}>
                          {`${say(perf.gain, true)} (${pct(perf.gainPct)})`}
                        </Text>
                        <Badge
                          label={perf.term === 'long' ? 'Long term' : 'Short term'}
                          tone="neutral"
                          align="end"
                        />
                      </VStack>
                    }
                    testID={`lot-${lot.id}`}
                  />
                ))}
              </Section>
            ) : null}
            {trades.length > 0 ? (
              <Section
                title="Trades and dividends"
                note={String(trades.length)}
                action={trades.length > ROWS ? (allTrades ? 'Show fewer' : 'Show all') : undefined}
                onAction={() => setAllTrades((v) => !v)}
                actionTestID="position-all-trades"
                testID="position-trades"
              >
                {(allTrades ? trades : trades.slice(0, ROWS)).map((a) => (
                  <ActivityRow key={a.id} activity={a} />
                ))}
              </Section>
            ) : null}
            {elsewhere.length > 0 ? (
              <Section title="Also held in" testID="position-elsewhere">
                {elsewhere.map((p) => {
                  const other = data.accounts.find((a) => a.id === p.h.accountId);
                  return (
                    <ListRow
                      key={p.h.id}
                      title={other?.name ?? 'Another account'}
                      subtitle={`${qty(p.h.quantity)} units`}
                      leading={
                        <Avatar
                          label={other?.institutionName ?? other?.name ?? '?'}
                          color={ACCOUNT_COLOR[other?.type ?? 'brokerage']}
                        />
                      }
                      trailing={
                        <Amount
                          amount={p.h.marketValue}
                          currency={p.h.currency}
                          format={{ cents: 'never' }}
                        />
                      }
                      onPress={() => goTo(`/networth/investments/${p.h.id}`)}
                      testID={`also-${p.h.id}`}
                    />
                  );
                })}
              </Section>
            ) : null}
          </>
        }
      />
    </Screen>
  );
}

type Range = '2W' | '1Y' | '2Y';
const RANGE_TEXT: Record<Range, string> = {
  '2W': 'in two weeks',
  '1Y': 'in a year',
  '2Y': 'in two years',
};

/** The price of one unit: every day of the last two weeks, and month by month before that. */
function PriceSection({
  data,
  position: { h, sec },
  today,
}: {
  data: FinanceDataset;
  position: Pick<Position, 'h' | 'sec'>;
  today: LocalDate;
}) {
  const [picked, setPicked] = useState<Range | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const now = decToNumber(h.price);

  const ranges = useMemo(() => {
    const asOf = h.priceAsOf.slice(0, 10);
    const points = data.prices
      .filter((p) => p.securityId === h.securityId && p.currency === h.currency && p.date < asOf)
      .map((p) => ({ date: p.date, value: decToNumber(p.close) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    points.push({ date: asOf, value: decToNumber(h.price) });
    const since = (date: LocalDate) => points.filter((p) => p.date >= date);
    const year = addMonths(today, -12);
    const all: Record<Range, typeof points> = {
      '2W': since(addDays(today, -15)),
      '1Y': monthEnds(since(year)),
      // Without anything older it would be the same line once more.
      '2Y': points[0]!.date < year ? monthEnds(since(addMonths(today, -24))) : [],
    };
    return (Object.keys(all) as Range[])
      .filter((r) => all[r].length > 1)
      .map((r) => ({ range: r, points: all[r] }));
  }, [data.prices, h, today]);

  const shown =
    ranges.find((r) => r.range === picked) ?? ranges.find((r) => r.range === '1Y') ?? ranges[0];
  const point = scrub === null ? undefined : shown?.points[scrub];
  const first = shown?.points[0];
  const value = point?.value ?? now;
  return (
    <Section title="Price" padded testID="position-price">
      <VStack gap="md">
        <VStack gap="xxs">
          <Text variant="amountLarge" numeric testID="position-price-now">
            {price(value, h.currency)}
          </Text>
          <Text variant="caption" tone="muted" numeric>
            {point
              ? formatShortDate(point.date, today)
              : first && shown && first.value > 0
                ? `${pct(now / first.value - 1)} ${RANGE_TEXT[shown.range]}`
                : `As of ${formatShortDate(h.priceAsOf.slice(0, 10), today)}`}
          </Text>
        </VStack>
        {shown ? (
          <LineChart
            values={shown.points.map((p) => p.value)}
            role="netWorth"
            height="small"
            onScrub={setScrub}
            labels={[
              formatShortDate(shown.points[0]!.date, today),
              formatShortDate(shown.points[shown.points.length - 1]!.date, today),
            ]}
            accessibilityLabel={`Price of ${sec?.symbol ?? 'this'}`}
            testID="position-chart"
          />
        ) : null}
        {ranges.length > 1 ? (
          <View style={styles.range}>
            <SegmentedControl
              accessibilityLabel="Price range"
              value={shown!.range}
              onChange={(r) => {
                setScrub(null);
                setPicked(r);
              }}
              options={ranges.map(({ range }) => ({ value: range, label: range }))}
            />
          </View>
        ) : null}
        <HStack gap="xs">
          <Text variant="caption" tone="muted">
            {[ASSET_CLASS[sec?.assetClass ?? 'other'].label, sec?.exchange]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </HStack>
      </VStack>
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  note: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
  range: { width: '100%', maxWidth: theme.size.touchTarget * 6 },
}));
