import { useState } from 'react';
import { Columns, useWide } from '../../design/components/Columns';
import { IconBadge } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { goTo } from '../../navigation/navigate';
import { DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { AllocationBar } from './AllocationBar';
import { noRateText } from './leftOut';
import { NetWorthHero } from './NetWorthHero';
import { OwnOrOwe, useOwnAndOwe } from './OwnAndOwe';
import type { NetWorthRange } from './range';
import { useInvested } from './useInvested';

/**
 * Net worth in detail: the full chart with its range, what you own and owe by
 * kind of account, and the way to Investments and Planning. Accounts opens it
 * on a phone; wide screens list it in the sidebar.
 */
export function NetWorthScreen() {
  const wide = useWide();
  const { currency, unknown, noRate, owe } = useOwnAndOwe();
  const [range, setRange] = useState<NetWorthRange>('1Y');
  return (
    <Screen
      title="Net worth"
      tab="networth"
      back={wide ? undefined : '/accounts'}
      backLabel="Back to accounts"
      actions={<CurrencyChip />}
      testID="screen-networth"
    >
      <NetWorthHero range={range} onRange={setRange} />
      {unknown.length > 0 ? (
        <Text variant="caption" tone="muted" testID="networth-unknown">
          {unknown.length === 1
            ? `Leaves out "${unknown[0]!.name}": its balance is unknown. Enter it on the account's page to count it.`
            : `Leaves out ${unknown.length} accounts whose balance is unknown: ${unknown.map((a) => `"${a.name}"`).join(', ')}. Enter a balance on each account's page to count it.`}
        </Text>
      ) : null}
      {noRate.length > 0 ? (
        <Text variant="caption" tone="muted" testID="networth-no-rate">
          {noRateText(noRate, currency)}
        </Text>
      ) : null}
      <Columns
        even
        main={
          <>
            <OwnOrOwe side="own" range={range} />
            <OwnOrOwe side="owe" range={range} />
          </>
        }
        side={
          <>
            <InvestedCard />
            <Section title="Planning">
              {owe.length > 0 ? (
                <ListRow
                  title="Pay off cards and loans"
                  subtitle="Due dates, interest, and when you'd be debt free"
                  leading={<IconBadge icon="credit-card" color="c2" />}
                  onPress={() => goTo('/networth/debts')}
                  showChevron
                  testID="open-debts"
                />
              ) : null}
              <ListRow
                title="Retirement and goals"
                subtitle="When you could stop working, and your goals"
                leading={<IconBadge icon="piggy-bank" color="c4" />}
                onPress={() => goTo('/planning')}
                accessibilityLabel="Open retirement and goals"
                showChevron
              />
            </Section>
          </>
        }
      />
    </Screen>
  );
}

/** What is invested, how it is spread and the gain so far; opens Investments. */
function InvestedCard() {
  const display = useMoneyDisplay();
  const { positions, totals, hasGain, allocation } = useInvested();
  if (positions.length === 0) return null;
  return (
    <Section
      title="Investments"
      onPressTitle={() => goTo('/networth/investments')}
      titleLabel="Open investments"
      padded
    >
      <VStack gap="md">
        <VStack gap="xxs">
          <DualAmount
            {...pickDual(display, totals, (t) => t.value)}
            size="large"
            align="left"
            format={{ cents: 'never' }}
          />
          {hasGain ? (
            <HStack gap="xs">
              <MoneyText
                amount={totals.main.gain}
                currency={display.reportCurrency}
                size="small"
                colorize="signed"
                format={{ cents: 'never', sign: 'always' }}
              />
              <Text variant="caption" tone="muted">
                not sold yet
              </Text>
            </HStack>
          ) : null}
        </VStack>
        <AllocationBar parts={allocation} />
      </VStack>
    </Section>
  );
}
