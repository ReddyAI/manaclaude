import { formatMoney, peopleIn, type Id, type Transaction } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Avatar } from '../../design/components/Decor';
import { FormGroup } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups } from '../../data/selectors';
import { useFinanceSelector } from '../../data/store';
import { NewTagField } from '../tags/NewTagField';
import { putOnAccount } from './actions';
import { owesText } from './owes';

/** Whose payment this is: it comes off what they owe and is no income of yours. */
export function PaidBackSheet({
  txn,
  visible,
  onClose,
}: {
  txn: Transaction;
  visible: boolean;
  onClose: () => void;
}) {
  const lookups = useLookups();
  const people = useFinanceSelector((d) => peopleIn(d.tags));
  const pick = (person: Id) => {
    haptic('confirm');
    putOnAccount(txn.id, person);
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Who paid you back?"
      testID="paid-back-sheet"
    >
      <VStack gap="lg">
        <Text variant="body" tone="muted">
          {`${formatMoney(Math.abs(txn.amount), txn.currency)} comes off what they owe you and isn't counted as income. Their next payments with the same name on them are recognised.`}
        </Text>
        {people.length > 0 ? (
          <SheetRows>
            {people.map((p) => (
              <ListRow
                key={p.id}
                title={p.name}
                subtitle={owesText(lookups.shared.accounts.get(p.id))}
                leading={<Avatar label={p.name} color={p.color} size="sm" />}
                showChevron
                onPress={() => pick(p.id)}
                testID={`paid-back-${p.id}`}
              />
            ))}
          </SheetRows>
        ) : null}
        <FormGroup label="Someone new">
          <NewTagField person onMade={(tag) => pick(tag.id)} testID="paid-back-add" />
        </FormGroup>
      </VStack>
    </BottomSheet>
  );
}
