import { router } from 'expo-router';
import { classifyAccountType, type Account, type Connection } from '@manaclaude/shared';
import { Card } from '../../design/components/Card';
import { Columns, useWide } from '../../design/components/Columns';
import { Badge } from '../../design/components/Controls';
import { Avatar, EmptyState, IconBadge } from '../../design/components/Decor';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { isBalanceUnknown } from '../../data/manualBalance';
import { useFinance } from '../../data/store';
import { goToScreen } from '../../navigation/navigate';
import { Amount } from '../currency/Amount';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { ReviewsBanner } from '../history/ReviewsBanner';
import { groupNoRateText } from '../networth/leftOut';
import { NetWorthHero } from '../networth/NetWorthHero';
import { OwnOrOwe } from '../networth/OwnAndOwe';
import { ACCOUNT_COLOR, ACCOUNT_GROUPS } from './accountTypes';
import { BrokenLogins } from './BrokenLogins';
import { connectionHealth, staleText } from './health';

/** Net worth on top, then every account in its group with the group's total. */
export function AccountsView({ onOpenConnections }: { onOpenConnections: () => void }) {
  const data = useFinance();
  const wide = useWide();
  const connections = new Map(data.connections.map((c) => [c.id, c]));
  const shown = data.accounts.filter((a) => !a.hidden);

  if (shown.length === 0)
    return (
      <>
        <ReviewsBanner />
        <Card>
          <EmptyState
            icon="wallet"
            title="No accounts yet"
            message="Link a bank, add a cash account or add one by hand from the Connections tab."
            actionLabel="Open Connections"
            onAction={onOpenConnections}
            testID="accounts-empty"
          />
        </Card>
        <AlsoHere />
      </>
    );

  const groups = ACCOUNT_GROUPS.map((g) => ({
    title: g.title,
    accounts: shown.filter((a) => g.types.includes(a.type)),
  })).filter((g) => g.accounts.length > 0);

  return (
    <Columns
      main={
        <>
          <NetWorthHero
            trailing={
              <Text
                variant="label"
                tone="accent"
                onPress={() => goToScreen('/networth')}
                accessibilityRole="button"
                accessibilityLabel="Net worth in detail"
                testID="open-networth"
              >
                Details
              </Text>
            }
          />
          <ReviewsBanner />
          <BrokenLogins />
          {groups.map((g) => (
            <AccountGroup key={g.title} {...g} connections={connections} />
          ))}
        </>
      }
      side={
        <>
          {/* The groups already say this on a phone; Net worth has it one tap away. */}
          {wide ? (
            <>
              <OwnOrOwe side="own" />
              <OwnOrOwe side="owe" />
            </>
          ) : null}
          <AlsoHere />
        </>
      }
    />
  );
}

function AccountGroup({
  title,
  accounts,
  connections,
}: {
  title: string;
  accounts: Account[];
  connections: ReadonlyMap<string, Connection>;
}) {
  const display = useMoneyDisplay();
  // An account whose balance nobody entered adds nothing to its group's total.
  const known = accounts.filter((a) => !isBalanceUnknown(a));
  const unknown = accounts.filter(isBalanceUnknown);
  const noRateNote = groupNoRateText(
    known.filter((a) => display.convert(a.balance, a.currency, display.reportCurrency) === null),
    display.reportCurrency,
  );
  const total = display.total(known.map((a) => ({ amount: signed(a), currency: a.currency })));
  return (
    <Section
      title={title}
      trailing={
        <MoneyText
          amount={total.amount}
          currency={total.currency}
          size="small"
          tone="muted"
          format={{ cents: 'never' }}
        />
      }
      foot={
        unknown.length > 0 || noRateNote ? (
          <>
            {unknown.length > 0 ? (
              <Text variant="caption" tone="muted" testID={`group-unknown-${title}`}>
                {unknown.length === 1
                  ? `The total leaves out "${unknown[0]!.name}": its balance is unknown.`
                  : `The total leaves out ${unknown.length} accounts whose balance is unknown.`}
              </Text>
            ) : null}
            {noRateNote ? (
              <Text variant="caption" tone="muted" testID={`group-no-rate-${title}`}>
                {noRateNote}
              </Text>
            ) : null}
          </>
        ) : undefined
      }
    >
      {accounts.map((a) => (
        <AccountRow
          key={a.id}
          account={a}
          connection={a.connectionId ? connections.get(a.connectionId) : undefined}
        />
      ))}
    </Section>
  );
}

/** What you owe counts against you, so a debt shows as a minus. */
const signed = (a: Account) =>
  classifyAccountType(a.type) === 'liability' ? -a.balance : a.balance;

function AccountRow({ account: a, connection }: { account: Account; connection?: Connection }) {
  const health =
    connection && connection.status !== 'healthy' ? connectionHealth(connection) : null;
  return (
    <ListRow
      title={a.name}
      subtitle={[
        a.institutionName,
        a.mask ? `••${a.mask}` : null,
        connection ? staleText(connection.lastSyncAt) : 'Manual',
      ]
        .filter(Boolean)
        .join(' · ')}
      leading={<Avatar label={a.institutionName ?? a.name} color={ACCOUNT_COLOR[a.type]} />}
      trailing={
        <VStack align="flex-end" gap="xxs">
          {isBalanceUnknown(a) ? (
            <Text variant="caption" tone="muted" testID={`account-unknown-${a.id}`}>
              Balance unknown
            </Text>
          ) : (
            <Amount amount={signed(a)} currency={a.currency} format={{ cents: 'auto' }} />
          )}
          {health ? <Badge label={health.label} tone={health.tone} align="end" /> : null}
        </VStack>
      }
      onPress={() => router.push({ pathname: '/accounts/[id]', params: { id: a.id } })}
      testID={`account-${a.id}`}
    />
  );
}

/** The screens that belong to your accounts but are not one of them. */
function AlsoHere() {
  return (
    <Section title="Also here">
      <ListRow
        title="Investments"
        subtitle="Holdings, gains and dividends"
        leading={<IconBadge icon="trending-up" color="c3" />}
        onPress={() => router.push('/networth/investments')}
        showChevron
        testID="open-investments"
      />
      <ListRow
        title="Cards and loans"
        subtitle="Due dates, interest, and when you'd be debt free"
        leading={<IconBadge icon="credit-card" color="c6" />}
        onPress={() => router.push('/networth/debts')}
        showChevron
        testID="open-debts"
      />
      <ListRow
        title="Retirement and goals"
        subtitle="When you could stop working, and your goals"
        leading={<IconBadge icon="piggy-bank" color="c4" />}
        onPress={() => router.push('/planning')}
        showChevron
        testID="open-planning"
      />
      <ListRow
        title="Gift cards and passes"
        subtitle="Balances and barcodes"
        leading={<IconBadge icon="ticket" color="c2" />}
        onPress={() => router.push('/passes')}
        showChevron
        testID="open-passes"
      />
      <ListRow
        title="Stored statements"
        subtitle="The files you imported"
        leading={<IconBadge icon="paperclip" color="c12" />}
        onPress={() => router.push('/vault')}
        showChevron
        testID="open-vault"
      />
    </Section>
  );
}
