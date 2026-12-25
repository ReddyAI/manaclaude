import { router } from 'expo-router';
import { Fragment, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { formatMoney, type Transaction } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Columns, useWide } from '../../design/components/Columns';
import { Banner } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { VStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/sync';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { useLookups } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { AlertsButton, AlertsEntry } from '../alerts/AlertsEntry';
import { InsightsCard } from '../insights/InsightsCard';
import { useInsights } from '../insights/useInsights';
import { Amount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { CashFlowEntry } from '../reports/CashFlowEntry';
import { SharedCard } from '../sharing/SharedCard';
import { CashQuickAddButton } from '../transactions/CashQuickAdd';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { homeOrder, splitColumns, type DashboardCardId } from './cardOrder';
import { BudgetCard, NetWorthCard, RecentCard, UpcomingCard } from './cards/HomeCards';
import { ReviewInbox } from './cards/ReviewInbox';
import { SpendingPulse } from './cards/SpendingPulse';
import { HomeCardsSheet } from './HomeCardsSheet';
import { cycleLook } from './lookCycle';
import { useHome } from './useHome';
import { WelcomeSurveyGate } from './WelcomeSurvey';

/**
 * Home. One number and its chart at the top, then what needs you (alerts,
 * transactions to review, bills coming up), then how things stand. Two layouts
 * behind a setting: widgets, led by what is left of the budgets, or one
 * safe-to-spend number. The first-run survey's answers order the cards, until
 * you arrange them yourself with the button at the end.
 */
export function DashboardScreen() {
  const lookups = useLookups();
  const { numbers: home, queue, recent } = useHome();
  const settings = useSettings();
  const insights = useInsights().shown;
  const wide = useWide();
  const backend = useBackendStatus();
  const backendReady = isBackendReady(useBackendConfig());
  const refreshControl = useRefreshControl();
  const [open, setOpen] = useState<Transaction | null>(null);
  const [choosing, setChoosing] = useState(false);
  const { spending, currency } = home;

  const cards: Record<DashboardCardId, ReactNode> = {
    alerts: <AlertsEntry />,
    insights: <InsightsCard insights={insights} />,
    review: <ReviewInbox queue={queue} lookups={lookups} onOpen={setOpen} />,
    upcoming: <UpcomingCard home={home} categories={lookups.categoriesById} wide={wide} />,
    shared: <SharedCard />,
    budget: <BudgetCard home={home} categories={lookups.categoriesById} />,
    netWorth: <NetWorthCard home={home} />,
    cashFlow: (
      <CashFlowEntry
        income={spending.summary.income}
        spending={spending.summary.spending}
        currency={currency}
      />
    ),
    recent: <RecentCard recent={recent} lookups={lookups} onOpen={setOpen} />,
    spending: <SpendingPulse home={home} show="spent" />,
    billsAndReview: (
      <View style={styles.pair}>
        <Card
          style={styles.stat}
          onPress={() => router.navigate('/recurring')}
          accessibilityLabel="Bills still due"
          containerStyle={styles.stat}
        >
          <VStack gap="xxs">
            <Text variant="label" tone="muted">
              Bills still due
            </Text>
            <Amount
              amount={home.billsLeft}
              currency={currency}
              align="left"
              size="large"
              format={{ cents: 'never' }}
              testID="bills-left"
            />
          </VStack>
        </Card>
        <Card
          style={styles.stat}
          onPress={() => router.navigate('/transactions/review')}
          accessibilityLabel="Transactions to review"
          containerStyle={styles.stat}
        >
          <VStack gap="xxs">
            <Text variant="label" tone="muted">
              To review
            </Text>
            <Text variant="amountLarge" numeric>
              {queue.length}
            </Text>
          </VStack>
        </Card>
      </View>
    ),
  };

  const safe = settings.dashboardLayout === 'safe_to_spend';
  const hero = safe ? (
    <Hero
      label="Safe to spend this month"
      caption={`${home.flex ? 'What is left of your flexible money' : 'Budget left after bills still due'}. About ${formatMoney(
        Math.round(Math.max(0, home.safeToSpend) / home.daysLeft),
        currency,
        { cents: 'never' },
      )} a day for ${home.daysLeft === 1 ? '1 day' : `${home.daysLeft} days`}.`}
    >
      <Amount
        amount={home.safeToSpend}
        currency={currency}
        size="hero"
        align="left"
        format={{ cents: 'never' }}
        tone={home.safeToSpend < 0 ? 'danger' : 'default'}
      />
    </Hero>
  ) : (
    <SpendingPulse home={home} show="left" />
  );
  const order = homeOrder(settings, insights[0]?.urgent);
  const [main, side] = splitColumns(order);
  const stack = (ids: readonly DashboardCardId[]) =>
    ids.map((id) => <Fragment key={id}>{cards[id]}</Fragment>);

  return (
    <Screen
      title="Home"
      tab="index"
      onTitleLongPress={cycleLook}
      titleLongPressHint="Long-press to switch to the next look"
      actions={
        <>
          <CurrencyChip />
          <AlertsButton />
          {wide ? null : (
            <IconButton
              icon="settings"
              accessibilityLabel="Settings"
              onPress={() => router.navigate('/settings')}
              testID="open-settings"
            />
          )}
        </>
      }
      overlay={<CashQuickAddButton />}
      refreshControl={refreshControl}
      testID="screen-dashboard"
    >
      {backend.mode === 'sample' ? (
        <Banner
          icon="info"
          action={backend.loading ? undefined : backendReady ? 'Check it' : 'Set it up'}
          onAction={() => router.push('/settings/backend')}
          actionTestID="sample-banner-open"
        >
          <Text variant="caption" tone="muted" testID="sample-banner">
            {!backendReady
              ? 'Sample data. Set up the backend to see your own accounts.'
              : backend.loading
                ? "Sample data while your backend's data loads."
                : "Sample data: your backend's data could not be loaded."}
          </Text>
        </Banner>
      ) : null}
      {wide ? (
        <Columns
          main={
            <>
              {hero}
              {stack(main)}
            </>
          }
          side={stack(side)}
        />
      ) : (
        <>
          {hero}
          {stack(order)}
        </>
      )}
      <Button
        label="Choose cards"
        icon="sliders-horizontal"
        variant="ghost"
        size="sm"
        onPress={() => setChoosing(true)}
        testID="home-choose-cards"
      />
      <HomeCardsSheet visible={choosing} onClose={() => setChoosing(false)} />
      <WelcomeSurveyGate />
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  pair: { flexDirection: 'row', gap: theme.space.md },
  stat: { flex: 1 },
}));
