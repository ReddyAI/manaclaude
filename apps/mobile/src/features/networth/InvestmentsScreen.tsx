import { Columns, useWide } from '../../design/components/Columns';
import { Avatar, EmptyState } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import { Amount, DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { ActivityRow } from './ActivityRow';
import { AllocationBar } from './AllocationBar';
import { ASSET_CLASS, pct, qty } from './assetClass';
import { BenchmarkSection } from './BenchmarkSection';
import { MoversSection } from './MoversSection';
import { DividendsSection, RealizedSection } from './RealizedSection';
import { costUnknownText, useInvested } from './useInvested';

/** Trades shown before "See all". */
const TRADES = 5;

/**
 * Investments: what everything is worth, what it did on the last trading day
 * and what it is made of, then each position (tap one for its page), the
 * S&P 500 comparison, the newest trades, gains taken by selling and dividends.
 */
export function InvestmentsScreen() {
  const data = useFinance();
  const display = useMoneyDisplay();
  // The sidebar lists this page, so there is nothing to go back to.
  const wide = useWide();
  const { positions, day, totals, hasGain, costUnknown, allocation, noRate } = useInvested();
  const benchmark = data.securities.find((s) => s.isBenchmark);
  // One price makes no line to compare with.
  const comparable = data.prices.filter((p) => p.securityId === benchmark?.id).length > 1;
  const symbols = new Map(data.securities.map((s) => [s.id, s.symbol]));
  const newest = [...data.activities].sort((a, b) => b.date.localeCompare(a.date));
  const moved = day ? <MoversSection positions={positions} when={day.when} /> : null;
  return (
    <Screen
      title="Investments"
      back={wide ? undefined : '/accounts'}
      actions={<CurrencyChip />}
      testID="screen-investments"
    >
      {positions.length > 0 ? (
        <Hero
          label="Invested"
          caption={
            day || hasGain ? (
              <VStack gap="xxs">
                {day ? (
                  <HStack gap="xs" wrap>
                    <MoneyText
                      amount={day.change}
                      currency={display.reportCurrency}
                      size="small"
                      colorize="signed"
                      format={{ cents: 'never', sign: 'always' }}
                      testID="invest-day"
                    />
                    <Text variant="label" tone="muted" numeric testID="invest-day-when">
                      {[pct(day.pct, 2), day.when].filter(Boolean).join(' ')}
                    </Text>
                  </HStack>
                ) : null}
                {hasGain ? (
                  <HStack gap="xs" wrap>
                    <DualAmount
                      {...pickDual(display, totals, (t) => t.gain)}
                      size="small"
                      colorize="signed"
                      align="left"
                      format={{ cents: 'never', sign: 'always' }}
                      testID="invest-unrealized"
                    />
                    <Text variant="label" tone="muted">
                      not sold yet
                    </Text>
                  </HStack>
                ) : null}
              </VStack>
            ) : undefined
          }
          footer={<AllocationBar parts={allocation} testID="invest-allocation" />}
        >
          <DualAmount
            {...pickDual(display, totals, (t) => t.value)}
            size="hero"
            align="left"
            format={{ cents: 'never' }}
            testID="invest-total"
          />
        </Hero>
      ) : null}
      {noRate ? (
        <Text variant="caption" tone="muted" testID="invest-holdings-no-rate">
          {`Value, cost and gains: ${noRate}`}
        </Text>
      ) : null}
      {hasGain && costUnknown.length > 0 ? (
        <Text variant="caption" tone="muted" testID="invest-cost-unknown">
          {costUnknownText(costUnknown)}
        </Text>
      ) : null}
      <Columns
        main={
          <>
            {benchmark && comparable ? <BenchmarkSection benchmark={benchmark} /> : null}
            {wide ? null : moved}
            <Section
              title="Positions"
              note={positions.length > 0 ? String(positions.length) : undefined}
            >
              {positions.length === 0 ? (
                <EmptyState
                  icon="chart-pie"
                  title="No investments yet"
                  message="Link a brokerage, Zerodha or a crypto exchange from Accounts, Connections."
                  testID="positions-empty"
                />
              ) : (
                positions.map(({ h, sec, summary }) => (
                  <ListRow
                    key={h.id}
                    title={sec?.symbol ?? h.securityId}
                    subtitle={[qty(h.quantity), sec?.name].filter(Boolean).join(' · ')}
                    leading={
                      <Avatar
                        label={sec?.symbol ?? '?'}
                        color={ASSET_CLASS[sec?.assetClass ?? 'other'].color}
                      />
                    }
                    onPress={() => goTo(`/networth/investments/${h.id}`)}
                    trailing={
                      <>
                        <Amount
                          amount={h.marketValue}
                          currency={h.currency}
                          format={{ cents: 'never' }}
                        />
                        {summary.costKnown && summary.unrealizedPct !== null ? (
                          <Text
                            variant="caption"
                            tone={summary.unrealized >= 0 ? 'income' : 'spending'}
                            numeric
                          >
                            {pct(summary.unrealizedPct)}
                          </Text>
                        ) : null}
                      </>
                    }
                    testID={`holding-${h.id}`}
                  />
                ))
              )}
            </Section>
          </>
        }
        side={
          <>
            {wide ? moved : null}
            {newest.length > 0 ? (
              <Section
                title="Trades and dividends"
                action={newest.length > TRADES ? 'See all' : undefined}
                onAction={() => goTo('/networth/investments/activity')}
                actionTestID="invest-activity-all"
                testID="invest-activity"
              >
                {newest.slice(0, TRADES).map((a) => (
                  <ActivityRow
                    key={a.id}
                    activity={a}
                    symbol={a.securityId ? symbols.get(a.securityId) : undefined}
                  />
                ))}
              </Section>
            ) : null}
            <RealizedSection />
            <DividendsSection />
          </>
        }
      />
    </Screen>
  );
}
