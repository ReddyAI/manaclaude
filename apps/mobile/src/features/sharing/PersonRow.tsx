import { View } from 'react-native';
import { formatShortDate } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Avatar } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import { goTo } from '../../navigation/navigate';
import { openAmounts } from './owes';
import { entryTitle, type PersonLine } from './overview';

/** Someone and what is open with them, on Home and on the shared costs page. */
export function PersonRow({ line }: { line: PersonLine }) {
  const { person, account } = line;
  const [last] = account.entries;
  const open = openAmounts(account);
  const [first] = open;
  return (
    <ListRow
      title={person.name}
      subtitle={
        last
          ? `${entryTitle(last, person.name)}, ${formatShortDate(last.txn.date)}`
          : 'Nothing shared yet'
      }
      leading={<Avatar label={person.name} color={person.color} />}
      trailing={
        first ? (
          <View style={styles.amounts}>
            {open.map((o) => (
              <MoneyText key={o.currency} amount={Math.abs(o.amount)} currency={o.currency} />
            ))}
            <Text variant="caption" tone="muted">
              {first.amount > 0 ? 'owes you' : 'you owe'}
            </Text>
          </View>
        ) : (
          <Text variant="label" tone="muted">
            Even
          </Text>
        )
      }
      showChevron
      onPress={() => goTo(`/shared/${person.id}`)}
      testID={`person-${person.id}`}
    />
  );
}

const styles = StyleSheet.create(() => ({
  amounts: { alignItems: 'flex-end' },
}));
