import type { Account } from '@manaclaude/shared';
import { useState } from 'react';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { haptic } from '../../design/haptics';
import { isBalanceUnknown } from '../../data/manualBalance';
import { useSettings } from '../../data/settingsStore';
import { useFinanceSelector } from '../../data/store';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { ACCOUNT_COLOR } from '../accounts/accountTypes';
import { bringBack } from './actions';
import { InsightRow } from './InsightRow';
import { PutAway } from './InsightsCard';
import { isSpendable, round } from './insights';
import { LowBalanceSheet } from './LowBalanceSheet';
import { useInsights } from './useInsights';

/**
 * /insights: everything worth knowing today, what was put away, and from
 * which balance down each account counts as low.
 */
export function InsightsScreen() {
  const { shown, away } = useInsights();
  const accounts = useFinanceSelector((d) => d.accounts);
  const low = useSettings().lowBalances ?? {};
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const refreshControl = useRefreshControl();
  const spendable = accounts.filter((a) => isSpendable(a) && !a.hidden && !isBalanceUnknown(a));

  return (
    <Screen
      title="Insights"
      back="/"
      refreshControl={refreshControl}
      width="narrow"
      testID="screen-insights"
    >
      {shown.length === 0 ? (
        <Card>
          <EmptyState
            icon="lightbulb"
            title="Nothing to point out"
            message="Each time your data loads, the app looks for bills your balance can't cover, budgets running out, prices that went up, gift cards about to expire and the like."
            testID="insights-empty"
          />
        </Card>
      ) : (
        <Section testID="insights-list">
          {shown.map((insight) => (
            <Animated.View key={insight.id} layout={LinearTransition} exiting={FadeOut}>
              <InsightRow insight={insight} button={<PutAway insight={insight} />} />
            </Animated.View>
          ))}
        </Section>
      )}
      {spendable.length > 0 ? (
        <Section
          title="Low balance"
          caption="Home says so when an account holds less than you set."
          testID="insights-low"
        >
          {spendable.map((a) => {
            const limit = low[a.id];
            return (
              <ListRow
                key={a.id}
                title={a.name}
                subtitle={limit === undefined ? 'Off' : `Under ${round(limit, a.currency)}`}
                leading={<IconBadge icon="wallet" color={ACCOUNT_COLOR[a.type]} />}
                trailing={<MoneyText amount={a.balance} currency={a.currency} size="small" />}
                onPress={() => setEditing(a)}
                accessibilityLabel={`Low balance of ${a.name}`}
                showChevron
                testID={`low-balance-${a.id}`}
              />
            );
          })}
        </Section>
      ) : null}
      {away.length > 0 ? (
        <Section
          title="Put away"
          note={String(away.length)}
          expanded={open}
          onToggle={() => setOpen((o) => !o)}
          titleLabel={`Put away, ${away.length}`}
          titleTestID="insights-away-toggle"
        >
          {away.map((insight) => (
            <InsightRow
              key={insight.id}
              insight={insight}
              dimmed
              button={
                <Button
                  label="Bring back"
                  size="sm"
                  variant="secondary"
                  accessibilityLabel={`Bring back: ${insight.title}`}
                  onPress={() => {
                    haptic('selection');
                    bringBack(insight.id);
                  }}
                  testID={`insight-back-${insight.id}`}
                />
              }
            />
          ))}
        </Section>
      ) : null}
      <LowBalanceSheet account={editing} onClose={() => setEditing(null)} />
    </Screen>
  );
}
