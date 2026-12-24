import { useState } from 'react';
import type { Holding } from '@manaclaude/shared';
import { Columns, useWide } from '../../design/components/Columns';
import { Avatar, EmptyState } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useOpened } from '../../design/useOpened';
import { useFinance } from '../../data/store';
import { Amount, DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { AllocationBar } from './AllocationBar';
import { ASSET_CLASS, pct, qty } from './assetClass';
import { BenchmarkSection } from './BenchmarkSection';
import { LotsSheet } from './LotsSheet';
import { DividendsSection, RealizedSection } from './RealizedSection';
import { costUnknownText, useInvested } from './useInvested';

/**
 * Investments: what everything is worth and what it is made of, then each
 * position (tap one for its lots), the S&P 500 comparison, gains taken by
 * selling and dividends.
 */
export function InvestmentsScreen() {
  const data = useFinance();
  const display = useMoneyDisplay();
  // The sidebar lists this page, so there is nothing to go back to.
  const wide = useWide();
  const [open, setOpen] = useState<Holding | null>(null);
  const opened = useOpened(open !== null);

  const { positions, totals, hasGain, costUnknown, allocation, noRate } = useInvested();
  const benchmark = data.securities.find((s) => s.isBenchmark);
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
            hasGain ? (
              <HStack gap="xs">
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
            {benchmark ? <BenchmarkSection benchmark={benchmark} /> : null}
            <Section
              title="Positions"
              note={positions.length > 0 ? String(positions.length) : undefined}
            >
              {positions.length === 0 ? (
                <EmptyState
                  icon="chart-pie"
                  title="No investments yet"
                  message="Link a brokerage, Zerodha or a crypto exchange from Accounts, Connectors."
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
                    onPress={() => setOpen(h)}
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
            <RealizedSection />
            <DividendsSection />
          </>
        }
      />
      {opened ? <LotsSheet holding={open} onClose={() => setOpen(null)} /> : null}
    </Screen>
  );
}
