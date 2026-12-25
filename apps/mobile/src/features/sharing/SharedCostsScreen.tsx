import { useState } from 'react';
import {
  formatMoney,
  formatShortDate,
  NO_SHARING,
  type Id,
  type SharingRule,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Columns } from '../../design/components/Columns';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useOpened } from '../../design/useOpened';
import { useLookups } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { goTo } from '../../navigation/navigate';
import { Amount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { NewTagField } from '../tags/NewTagField';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { PersonRow } from './PersonRow';
import { RuleSheet } from './RuleSheet';
import { splitText } from './sharing';
import { useSharedOverview } from './useSharedOverview';

/**
 * /shared: who owes you what, what you owe, and everything that is always
 * shared. The balances come from the transactions themselves, so nothing here
 * is typed in twice.
 */
export function SharedCostsScreen() {
  const lookups = useLookups();
  const { sharing = NO_SHARING } = useSettings();
  const { owed, owe, open, even, earlier, currency } = useSharedOverview();
  const [adding, setAdding] = useState(false);
  const [rule, setRule] = useState<{ rule: SharingRule | null } | null>(null);
  const [shownRule, setShownRule] = useState<SharingRule | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [txn, setTxn] = useState<Transaction | null>(null);
  const addOpened = useOpened(adding);
  const ruleOpened = useOpened(rule !== null);
  const nameOf = (person: Id) => lookups.shared.people.get(person)?.name ?? 'Someone';
  const net = owed - owe;
  const money = (n: number) => formatMoney(n, currency);
  const waiting = sharing.waiting.flatMap((w) => {
    const t = lookups.transactionsById.get(w.transactionId);
    return t ? [{ txn: t, split: w.split }] : [];
  });
  const openRule = (r: SharingRule | null) => {
    setShownRule(r);
    setRule({ rule: r });
  };

  if (lookups.shared.people.size === 0)
    return (
      <Screen title="Shared costs" back="/transactions" width="narrow" testID="screen-shared">
        <Card>
          <EmptyState
            icon="users"
            title="Split costs with roommates or friends"
            message="Open a purchase and tap Share. Only your part counts as your spending, and what they pay you back stays out of your income."
            testID="shared-empty"
          />
        </Card>
        <Section title="Who do you share with?" padded>
          <NewTagField person onMade={() => {}} testID="shared-first" />
        </Section>
      </Screen>
    );

  const everyone = [...open, ...even];
  return (
    <Screen
      title="Shared costs"
      back="/transactions"
      actions={
        <>
          <CurrencyChip />
          <IconButton
            icon="plus"
            accessibilityLabel="Add someone"
            onPress={() => setAdding(true)}
            testID="shared-add"
          />
        </>
      }
      testID="screen-shared"
    >
      <Hero
        label={net < 0 ? 'You owe' : 'Owed to you'}
        caption={
          open.length === 0
            ? 'Nobody owes anybody.'
            : owed > 0 && owe > 0
              ? `${money(owed)} owed to you, ${money(owe)} you owe.`
              : open.length === 1
                ? `${owed > 0 ? 'By' : 'To'} ${open[0]!.person.name}.`
                : `${owed > 0 ? 'By' : 'To'} ${open.length} people.`
        }
        testID="shared-total"
      >
        <Amount amount={Math.abs(net)} currency={currency} size="hero" align="left" />
      </Hero>
      <Columns
        main={
          <>
            {everyone.length > 0 ? (
              <Section title="People" testID="shared-people">
                {everyone.map((line) => (
                  <PersonRow key={line.person.id} line={line} />
                ))}
              </Section>
            ) : null}
            {earlier.length > 0 ? (
              <Section
                title="Earlier"
                note={String(earlier.length)}
                expanded={showEarlier}
                onToggle={() => setShowEarlier(!showEarlier)}
                titleTestID="shared-earlier"
              >
                {earlier.map((line) => (
                  <PersonRow key={line.person.id} line={line} />
                ))}
              </Section>
            ) : null}
          </>
        }
        side={
          <>
            {waiting.length > 0 ? (
              <Section
                title="Waiting for the bank"
                foot="Divided as soon as the bank settles them."
                testID="shared-waiting"
              >
                {waiting.map(({ txn: t, split }) => (
                  <ListRow
                    key={t.id}
                    title={t.name}
                    subtitle={`${splitText(split, nameOf)}, ${formatShortDate(t.date)}`}
                    trailing={<MoneyText amount={t.amount} currency={t.currency} />}
                    onPress={() => setTxn(t)}
                    testID={`shared-waiting-${t.id}`}
                  />
                ))}
              </Section>
            ) : null}
            <Section
              title="Always shared"
              foot="New purchases there are divided by themselves and wait for your check in the review queue. To add a shop, share something you bought there and turn on Always share."
              testID="shared-rules"
            >
              {sharing.rules.length === 0 ? (
                <Text variant="body" tone="muted" style={styles.pad}>
                  Nothing yet. Rent, the power bill and the grocery store are good ones to start
                  with.
                </Text>
              ) : (
                sharing.rules.map((r) => {
                  const account =
                    r.on === 'account' ? lookups.accountsById.get(r.match) : undefined;
                  return (
                    <ListRow
                      key={r.id}
                      title={r.on === 'shop' ? r.match : (account?.name ?? 'An account')}
                      subtitle={splitText(r.split, nameOf)}
                      leading={
                        <IconBadge
                          icon={r.on === 'shop' ? 'repeat' : 'credit-card'}
                          color="c6"
                          size="sm"
                        />
                      }
                      showChevron
                      onPress={() => openRule(r)}
                      testID={`shared-rule-${r.id}`}
                    />
                  );
                })
              )}
              <HStack style={styles.pad}>
                <Button
                  label="Share a whole card"
                  icon="plus"
                  variant="secondary"
                  size="sm"
                  onPress={() => openRule(null)}
                  testID="shared-rule-add"
                />
              </HStack>
            </Section>
          </>
        }
      />
      {addOpened ? (
        <BottomSheet
          visible={adding}
          onClose={() => setAdding(false)}
          title="Add someone"
          testID="shared-add-sheet"
        >
          <NewTagField
            person
            onMade={(tag) => {
              setAdding(false);
              goTo(`/shared/${tag.id}`);
            }}
            testID="shared-new"
          />
        </BottomSheet>
      ) : null}
      {ruleOpened ? (
        <RuleSheet rule={shownRule} visible={rule !== null} onClose={() => setRule(null)} />
      ) : null}
      <TransactionDetailSheet txn={txn} lookups={lookups} onClose={() => setTxn(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  pad: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.sm },
}));
