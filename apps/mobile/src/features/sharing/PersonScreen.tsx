import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import {
  formatMoney,
  formatShortDate,
  NO_SHARING,
  type LedgerEntry,
  type Tag,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Columns } from '../../design/components/Columns';
import { TextField } from '../../design/components/Controls';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useLookups } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { goBack, goReplace, goTo } from '../../navigation/navigate';
import { filterPath } from '../transactions/filters';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { changeSharing } from './actions';
import { openAmounts } from './owes';
import { askText, entryTitle } from './overview';
import { PersonSheet } from './PersonSheet';
import { SettleSheet } from './SettleSheet';
import { shareMessage } from './shareMessage';
import { addPayer, dropPayer } from './sharing';
import { TheyPaidSheet } from './TheyPaidSheet';

/** The latest entries; Transactions has all of them. */
const SHOWN = 40;

/**
 * /shared/<id>: what is open with one person, every purchase and payment that
 * makes it up, a message that asks for it, and the names their payments come
 * under.
 */
export function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const lookups = useLookups();
  const { sharing = NO_SHARING } = useSettings();
  /** Someone just removed, so the page doesn't change while it closes. */
  const [removed, setRemoved] = useState<Tag | null>(null);
  const person = lookups.shared.people.get(id) ?? removed;
  const account = lookups.shared.accounts.get(id);
  const [editing, setEditing] = useState(false);
  const [settling, setSettling] = useState(false);
  const [theyPaid, setTheyPaid] = useState(false);
  const [copied, setCopied] = useState(false);
  const [name, setName] = useState('');
  const [txn, setTxn] = useState<Transaction | null>(null);
  const editOpened = useOpened(editing);
  const settleOpened = useOpened(settling);
  const theyPaidOpened = useOpened(theyPaid);

  if (!person)
    return (
      <Screen title="Shared costs" back="/shared" testID="screen-person">
        <Card>
          <EmptyState
            icon="users"
            title="Nobody here"
            message="They may have been removed on another device."
            actionLabel="Shared costs"
            onAction={() => goReplace('/shared')}
            testID="person-missing"
          />
        </Card>
      </Screen>
    );

  const open = openAmounts(account);
  const [first, ...more] = open;
  const entries = account?.entries ?? [];
  const payers = sharing.paysAs[person.id] ?? [];
  const owesMe = open.some((o) => o.amount > 0);
  const also = more
    .map(
      (o) =>
        `${formatMoney(Math.abs(o.amount), o.currency)} ${o.amount > 0 ? 'owed to you' : 'you owe'}`,
    )
    .join(', ');

  const ask = async () => {
    if (!account) return;
    haptic('tap');
    setCopied((await shareMessage(askText(person, account))) === 'copied');
  };
  const addName = () => {
    if (!name.trim()) return;
    haptic('confirm');
    changeSharing((s) => addPayer(s, person.id, name));
    setName('');
  };

  const row = (entry: LedgerEntry) => (
    <ListRow
      key={entry.txn.id}
      title={entryTitle(entry, person.name)}
      subtitle={[
        formatShortDate(entry.txn.date),
        entry.whole
          ? `their part of ${formatMoney(Math.abs(entry.whole.amount), entry.whole.currency)}`
          : lookups.accountsById.get(entry.txn.accountId)?.name,
      ]
        .filter(Boolean)
        .join(' · ')}
      leading={
        <IconBadge
          icon={
            entry.whole
              ? (lookups.categoriesById.get(entry.whole.categoryId ?? '')?.icon ?? 'circle')
              : 'hand-coins'
          }
          color={
            entry.whole
              ? (lookups.categoriesById.get(entry.whole.categoryId ?? '')?.color ?? 'c12')
              : person.color
          }
          size="sm"
        />
      }
      trailing={
        <MoneyText
          amount={entry.change}
          currency={entry.txn.currency}
          format={{ sign: 'always' }}
          tone={entry.change < 0 ? 'muted' : 'default'}
        />
      }
      onPress={() => setTxn(entry.whole ?? entry.txn)}
      testID={`entry-${entry.txn.id}`}
    />
  );

  return (
    <Screen
      title={person.name}
      back="/shared"
      actions={
        <IconButton
          icon="pencil"
          accessibilityLabel={`Change ${person.name}`}
          onPress={() => setEditing(true)}
          testID="person-edit"
        />
      }
      testID="screen-person"
    >
      <Hero
        label={
          !first
            ? `You and ${person.name} are even`
            : first.amount > 0
              ? `${person.name} owes you`
              : `You owe ${person.name}`
        }
        caption={also ? `And ${also}.` : undefined}
        footer={
          <HStack gap="sm" wrap>
            {owesMe ? (
              <Button
                label={copied ? 'Copied' : 'Ask for it'}
                icon={copied ? 'check' : 'share-2'}
                size="sm"
                accessibilityLabel={`Ask ${person.name} for it, with what it is for`}
                onPress={() => void ask()}
                yours
                testID="person-ask"
              />
            ) : null}
            <Button
              label="Settle in cash"
              icon="banknote"
              variant="secondary"
              size="sm"
              onPress={() => setSettling(true)}
              testID="person-settle"
            />
            <Button
              label="They paid"
              icon="receipt"
              variant="secondary"
              size="sm"
              accessibilityLabel={`${person.name} paid for something that is partly yours`}
              onPress={() => setTheyPaid(true)}
              testID="person-they-paid"
            />
          </HStack>
        }
        testID="person-total"
      >
        <MoneyText
          amount={Math.abs(first?.amount ?? 0)}
          currency={first?.currency ?? 'USD'}
          size="hero"
        />
      </Hero>
      <Columns
        main={
          entries.length === 0 ? (
            <Card>
              <EmptyState
                icon="users"
                title="Nothing shared yet"
                message={`Open a purchase, tap Share and pick ${person.name}.`}
                actionLabel="Transactions"
                onAction={() => goBack('/transactions')}
                testID="person-empty"
              />
            </Card>
          ) : (
            <Section
              title="History"
              caption={`Above zero adds to what ${person.name} owes you, below zero comes off.`}
              action={entries.length > SHOWN ? 'See all' : undefined}
              onAction={() =>
                goTo(filterPath({ tagIds: [person.id] }, `Shared with ${person.name}`))
              }
              testID="person-history"
            >
              {entries.slice(0, SHOWN).map(row)}
            </Section>
          )
        }
        side={
          <Section
            title="Their payments"
            foot={`Money that comes in under one of these names is taken off what ${person.name} owes, by itself.`}
            testID="person-names"
          >
            <ListRow
              title={person.name}
              subtitle="The name you gave them"
              dense
              testID="person-own-name"
            />
            {payers.map((p) => (
              <ListRow
                key={p}
                title={p}
                dense
                trailing={
                  <IconButton
                    icon="x"
                    size="sm"
                    accessibilityLabel={`Take out ${p}`}
                    onPress={() => {
                      haptic('tap');
                      changeSharing((s) => dropPayer(s, person.id, p));
                    }}
                    testID={`payer-remove-${p}`}
                  />
                }
              />
            ))}
            <View style={styles.pad}>
              <TextField
                placeholder="Name their bank shows"
                accessibilityLabel="Another name on their payments"
                value={name}
                onChangeText={setName}
                onSubmitEditing={addName}
                autoCapitalize="words"
                trailing={
                  <Button
                    label="Add"
                    size="sm"
                    variant="secondary"
                    disabled={!name.trim()}
                    onPress={addName}
                    accessibilityLabel="Add this name"
                    testID="payer-add"
                  />
                }
                testID="payer-name"
              />
            </View>
          </Section>
        }
      />
      {settleOpened ? (
        <SettleSheet
          person={person}
          account={account}
          visible={settling}
          onClose={() => setSettling(false)}
        />
      ) : null}
      {theyPaidOpened ? (
        <TheyPaidSheet person={person} visible={theyPaid} onClose={() => setTheyPaid(false)} />
      ) : null}
      {editOpened ? (
        <PersonSheet
          person={person}
          used={entries.length > 0}
          visible={editing}
          onClose={() => setEditing(false)}
          onRemove={() => setRemoved(person)}
          onRemoved={() => {
            setEditing(false);
            goBack('/shared');
          }}
        />
      ) : null}
      <Text variant="caption" tone="muted">
        {`Only you see this. ${person.name} gets nothing from the app unless you send it.`}
      </Text>
      <TransactionDetailSheet txn={txn} lookups={lookups} onClose={() => setTxn(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  pad: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.sm },
}));
